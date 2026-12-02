/* Interface : chantiers, liste des accès, carte, sauvegarde. */
'use strict';
{
  /* ---------- Stockage IndexedDB ---------- */
  const DB = (() => {
    let dbp;
    const open = () => dbp || (dbp = new Promise((res, rej) => {
      const r = indexedDB.open('acces-chantier', 2);
      r.onupgradeneeded = () => { const d = r.result; for (const [n, k] of [['chantiers', 'id'], ['referentiel', 'key'], ['docs', 'id']]) if (!d.objectStoreNames.contains(n)) d.createObjectStore(n, { keyPath: k }); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    }));
    const tx = async (store, mode, fn) => { const d = await open(); return new Promise((res, rej) => { const t = d.transaction(store, mode); const s = t.objectStore(store); const out = fn(s); t.oncomplete = () => res(out && out.result !== undefined ? out.result : out); t.onerror = () => rej(t.error); }); };
    return {
      all: s => tx(s, 'readonly', st => st.getAll()),
      put: (s, v) => tx(s, 'readwrite', st => st.put(v)),
      del: (s, k) => tx(s, 'readwrite', st => st.delete(k)),
      clear: s => tx(s, 'readwrite', st => st.clear())
    };
  })();

  /* ---------- Outils ---------- */
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const STATUT = { confirme: 'Confirmé', probable: 'Probable', averifier: 'À vérifier' };
  const fmtDate = t => t ? new Date(t).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—';
  const toast = (t, ms = 3000) => { const e = $('toast'); e.textContent = t; e.hidden = false; clearTimeout(toast.tm); toast.tm = setTimeout(() => e.hidden = true, ms); };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  function download(name, text, type) {
    const blob = new Blob([text], { type });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  let current = null, map = null, layers = null, hideSt = new Set(), fType = 'tous', fSrc = 'tous', fPk = 'tous', picking = null, baseLayers = null;

  /* ---------- Navigation ---------- */
  function show(view, title) {
    for (const v of ['vHome', 'vNew', 'vChantier']) $(v).hidden = v !== view;
    $('btnBack').hidden = view === 'vHome';
    $('title').textContent = title || 'Accès chantier';
    $('btnDelCh').hidden = view !== 'vChantier';
    $('title').classList.toggle('clickable', view === 'vChantier');
    window.scrollTo(0, 0);
  }
  $('btnBack').onclick = () => { history.length > 1 && location.hash ? history.back() : home(); };
  window.addEventListener('popstate', () => { if (!location.hash) home(true); });

  /* ---------- Accueil ---------- */
  async function home(fromPop) {
    if (!fromPop && location.hash) history.replaceState(null, '', location.pathname);
    stopLoc(); show('vHome'); current = null;
    const list = (await DB.all('chantiers')).sort((a, b) => b.maj - a.maj);
    $('chantierList').innerHTML = list.length ? list.map(c => {
      const n = c.acces.length, ok = c.acces.filter(a => a.statut === 'confirme').length;
      return `<div class="card" data-id="${esc(c.id)}"><div class="t"><span>${esc(c.nom)}</span><span class="pk">${c.mode === 'carte' ? 'zone carte' : 'L.' + esc(c.ligne)}</span></div>
      <div class="s">${c.mode === 'carte' ? '' : 'PK ' + Data.fmtPK(c.pkd) + ' → ' + Data.fmtPK(c.pkf) + ' · '}${n} accès dont ${ok} confirmé(s) · modifié ${fmtDate(c.maj)}</div></div>`;
    }).join('') : '<div class="empty">Aucun chantier pour l\'instant.<br>Appuie sur « Nouveau chantier ».</div>';
    for (const el of $('chantierList').querySelectorAll('.card')) el.onclick = () => openChantier(el.dataset.id);
    const ref = await DB.all('referentiel');
    $('refInfo').innerHTML = ref.length ? `<p>${ref.length} accès confirmé(s) enregistrés.</p>` + ref.slice(0, 50).map(r => `<div class="s">• ${esc(r.nom)} — ${esc(r.type)}${isFinite(r.pk) ? ' — PK ' + Data.fmtPK(r.pk) : ''}</div>`).join('') : '<p class="hint">Aucun pour l\'instant.</p>';
  }

  /* ---------- Nouveau chantier ---------- */
  $('btnNew').onclick = () => { history.pushState(null, '', '#nouveau'); show('vNew', 'Nouveau chantier'); $('newMsg').textContent = ''; };
  $('formNew').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const pkd = Data.parsePK(f.get('pkd')), pkf = Data.parsePK(f.get('pkf'));
    const msg = $('newMsg'); msg.className = 'msg';
    if (!isFinite(pkd) || !isFinite(pkf)) { msg.className = 'msg err'; msg.textContent = 'PK non compris. Écris par exemple 75+200 ou 75.2'; return; }
    const ligne = String(f.get('ligne')).replace(/\D/g, '');
    if (ligne.length !== 6) { msg.className = 'msg err'; msg.textContent = 'Le code ligne doit faire 6 chiffres (ex : 420000).'; return; }
    const c = { id: uid(), nom: f.get('nom').trim(), ligne, pkd, pkf, rayon: +f.get('rayon'), mode: 'pk', acces: [], lines: [], cree: Date.now(), maj: Date.now(), majRecherche: null };
    await DB.put('chantiers', c);
    e.target.reset();
    await openChantier(c.id, true);
  };

  /* ---------- Chantier ---------- */
  // accès trouvé automatiquement et jamais touché par l'utilisateur
  const estAuto = a => a.statut !== 'confirme' && !a.modifie && !a.deplace && !(a.sources || []).some(x => x === 'Manuel' || x === 'Excel' || x === 'Référentiel');
  // Mise à jour : les accès automatiques passent de « Probable » à « À vérifier »
  async function migrerStatuts() {
    for (const c of await DB.all('chantiers')) {
      if (c.migAverifier) continue;
      for (const a of c.acces || []) if (a.statut === 'probable' && estAuto(a)) a.statut = 'averifier';
      c.migAverifier = 1; await DB.put('chantiers', c);
    }
  }
  async function openChantier(id, replace) {
    const c = (await DB.all('chantiers')).find(x => x.id === id); if (!c) return home();
    current = c;
    history[replace ? 'replaceState' : 'pushState'](null, '', '#chantier');
    show('vChantier', c.nom);
    $('chMsg').textContent = ''; hideSt = new Set(); fType = fSrc = fPk = 'tous'; $('qAcces').value = '';
    $('pkFilter').hidden = c.mode === 'carte'; syncFilterInputs();
    searchId++; searching = false; $('btnSearch').textContent = '↻ Relancer la recherche'; $('btnSearch').classList.remove('busy');
    initMap(); render();
    paintMeteo(); majMeteo(); paintDocsBtn();
    if (!c.majRecherche) runSearch(); // recherche jamais terminée (appli fermée pendant la recherche…)
  }

  let watchId = null, locMk = null, locCirc = null, firstFix = false;
  function stopLoc() {
    if (watchId !== null) navigator.geolocation.clearWatch(watchId); watchId = null;
    if (locMk) { locMk.remove(); locCirc.remove(); locMk = locCirc = null; }
    $('posInfo').hidden = true; document.getElementById('btnLoc')?.classList.remove('on');
  }
  function toggleLoc() {
    if (watchId !== null) return stopLoc();
    if (!navigator.geolocation) return toast('Position non disponible sur ce téléphone.');
    document.getElementById('btnLoc').classList.add('on'); firstFix = true;
    $('posInfo').hidden = false; $('posInfo').textContent = 'Recherche de ta position…';
    watchId = navigator.geolocation.watchPosition(p => {
      const ll = [p.coords.latitude, p.coords.longitude], c = current; if (!c) return;
      if (!locMk) { locCirc = L.circle(ll, { radius: p.coords.accuracy, color: '#2563eb', weight: 1, fillOpacity: .12, interactive: false }).addTo(map); locMk = L.circleMarker(ll, { radius: 8, color: '#fff', weight: 3, fillColor: '#2563eb', fillOpacity: 1, interactive: false }).addTo(map); }
      locMk.setLatLng(ll); locCirc.setLatLng(ll).setRadius(p.coords.accuracy);
      if (firstFix) { map.setView(ll, Math.max(map.getZoom(), 16)); firstFix = false; }
      const ref = (c.lines || []).concat(c.contexte || []).filter(l => l[0] && l[0].length > 2);
      const n = ref.length ? Data.nearestOnLines(ll, ref) : { d: NaN, pk: NaN };
      const cote = coteOf({ lat: ll[0], lon: ll[1] }, c);
      $('posInfo').textContent = isFinite(n.pk) && n.d < 2000 ? `Tu es au PK ≈ ${Data.fmtPK(n.pk)}, à ${Math.round(n.d)} m de la voie${cote ? ' (côté ' + cote + ')' : ''} · précision ${Math.round(p.coords.accuracy)} m` : `Tu es loin de la ligne du chantier · précision ${Math.round(p.coords.accuracy)} m`;
    }, () => { toast('Position refusée ou introuvable. Autorise la localisation.'); stopLoc(); }, { enableHighAccuracy: true, maximumAge: 5000 });
  }
  function initMap() {
    if (!map) {
      map = L.map('map', { zoomControl: false });
      baseLayers = { plan: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }), sat: satLayer() };
      baseLayers.plan.addTo(map);
      layers = L.layerGroup().addTo(map);
      hectoLayer = L.layerGroup();
      const hm = () => { if (map.getZoom() >= 16) hectoLayer.addTo(map); else hectoLayer.remove(); };
      map.on('zoomend', hm); hm();
      const Zoom = L.Control.extend({ options: { position: 'topright' }, onAdd() {
        const b = L.DomUtil.create('button', 'zoom-zone'); b.type = 'button'; b.textContent = '⤢'; b.setAttribute('aria-label', 'Voir toute la zone du chantier'); b.title = 'Voir toute la zone du chantier';
        L.DomEvent.disableClickPropagation(b); b.onclick = () => zoomZone(); return b; } });
      new Zoom().addTo(map);
      const Loc = L.Control.extend({ options: { position: 'topright' }, onAdd() {
        const b = L.DomUtil.create('button', 'loc-btn'); b.type = 'button'; b.id = 'btnLoc'; b.textContent = '◎'; b.title = 'Ma position en direct'; b.setAttribute('aria-label', 'Ma position en direct');
        L.DomEvent.disableClickPropagation(b); b.onclick = toggleLoc; return b; } });
      new Loc().addTo(map);
      map.on('click', e => { if (picking) picking(e.latlng); });
    }
    setTimeout(() => map.invalidateSize(), 50);
  }

  const color = s => ({ confirme: '#1d8a4b', probable: '#d97706', averifier: '#5b6b88' }[s] || '#5b6b88');
  const satLayer = () => L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 20, maxNativeZoom: 19, attribution: 'Imagerie © Esri' });
  // côté de la voie : voie principale la plus proche (V1, V2…)
  function coteOf(a, c) {
    if (a.cote) return a.cote;
    let best = { d: Infinity, n: '' };
    for (const v of c.voies || []) {
      const m = String(v.nom || '').match(/^V?(\d{1,2})$/i); if (!m) continue;
      const r = Data.nearestOnLines([a.lat, a.lon], [v.pts]); if (r.d < best.d) best = { d: r.d, n: 'V' + m[1] };
    }
    return best.d < 200 ? best.n : '';
  }
  let shownKeys = [], hectoLayer = null;
  let zoneBounds = [], keepView = false, showPoteaux = false;
  try { showPoteaux = localStorage.getItem('poteaux') === '1'; } catch (e) {}
  const paintPot = () => { $('btnPoteaux').setAttribute('aria-pressed', String(showPoteaux)); $('btnPoteaux').textContent = showPoteaux ? 'Masquer poteaux' : 'Afficher poteaux'; };
  paintPot();
  $('btnPoteaux').onclick = () => {
    showPoteaux = !showPoteaux; paintPot();
    try { localStorage.setItem('poteaux', showPoteaux ? '1' : '0'); } catch (e) {}
    if (showPoteaux && current && !(current.poteaux || []).length) toast('Aucun poteau connu dans OpenStreetMap ici (ou relance la recherche).', 4000);
    render(true);
  };
  const filtrePK = c => { const a = isFinite(c.fpkd) ? c.fpkd : c.pkd, b = isFinite(c.fpkf) ? c.fpkf : c.pkf; return [Math.min(a, b), Math.max(a, b)]; };
  // découpe une ligne [[lat,lon,pk]] en morceaux dans / hors du filtre
  function splitPK(l, cuts, cls) {
    const parts = []; let cur = null;
    const add = (p, k) => { if (!cur || cur.k !== k) { const prev = cur && cur.pts[cur.pts.length - 1]; cur = { k, pts: prev ? [prev] : [] }; parts.push(cur); } cur.pts.push(p); };
    for (let i = 0; i < l.length; i++) {
      const p = l[i];
      if (i > 0) {
        const q = l[i - 1];
        const cs = cuts.filter(x => (q[2] - x) * (p[2] - x) < 0).sort((x, y) => q[2] < p[2] ? x - y : y - x);
        for (const x0 of cs) { const t = (x0 - q[2]) / (p[2] - q[2]); const x = [q[0] + (p[0] - q[0]) * t, q[1] + (p[1] - q[1]) * t, x0]; const mid = q[2] < p[2] ? x0 + 1e-6 : x0 - 1e-6; add(x, cur.k); add(x, cls(mid)); }
      }
      add(p, cls(p[2]));
    }
    return parts.filter(x => x.pts.length >= 2);
  }
  function pointAtPK(lines, pk) {
    for (const l of lines) for (let i = 1; i < l.length; i++) { const q = l[i - 1], p = l[i]; if ((q[2] - pk) * (p[2] - pk) <= 0 && q[2] !== p[2]) { const t = (pk - q[2]) / (p[2] - q[2]); return [q[0] + (p[0] - q[0]) * t, q[1] + (p[1] - q[1]) * t]; } }
    return null;
  }
  function syncFilterInputs() { const c = current; if (!c || c.mode === 'carte') return; const [fa, fb] = filtrePK(c); $('fPkd').value = Data.fmtPK(c.pkd > c.pkf ? fb : fa); $('fPkf').value = Data.fmtPK(c.pkd > c.pkf ? fa : fb); }
  async function applyFilter() {
    const c = current; let a = Data.parsePK($('fPkd').value), b = Data.parsePK($('fPkf').value);
    const lo = Math.min(c.pkd, c.pkf), hi = Math.max(c.pkd, c.pkf);
    if (!isFinite(a)) a = c.pkd; if (!isFinite(b)) b = c.pkf;
    a = Math.max(lo, Math.min(hi, a)); b = Math.max(lo, Math.min(hi, b));
    c.fpkd = a; c.fpkf = b; syncFilterInputs(); await save(); render(); majMeteo();
  }
  $('fPkd').onchange = applyFilter; $('fPkf').onchange = applyFilter;
  $('fReset').onclick = async () => { delete current.fpkd; delete current.fpkf; syncFilterInputs(); await save(); render(); majMeteo(); };
  for (const b of $('baseSeg').querySelectorAll('button[data-b]')) b.onclick = () => {
    for (const x of $('baseSeg').querySelectorAll('button[data-b]')) x.classList.toggle('on', x === b);
    for (const k in baseLayers) map.removeLayer(baseLayers[k]); baseLayers[b.dataset.b].addTo(map);
  };
  function zoomZone() { if (zoneBounds.length) map.fitBounds(zoneBounds, { padding: [24, 24] }); else map.setView([46.6, 2.4], 5); }
  function render(keep) {
    keepView = !!keep;
    const c = current; if (!c) return;
    $('chInfo').innerHTML = (c.mode === 'carte' ? 'Zone définie sur la carte' : `Ligne <b>${esc(c.ligne)}</b>${c.nomLigne ? ' (' + esc(c.nomLigne) + ')' : ''} · PK <b>${Data.fmtPK(c.pkd)}</b> → <b>${Data.fmtPK(c.pkf)}</b>`) +
      `<br><span class="hint">Dernière recherche : ${fmtDate(c.majRecherche)}${navigator.onLine ? '' : ' · hors connexion : données enregistrées affichées'}</span>`;
    // filtre PK
    const [fa, fb] = filtrePK(c);
    const inF = a => c.mode === 'carte' || !isFinite(a.pk) || (a.pk >= fa && a.pk <= fb);
    // carte
    layers.clearLayers();
    const bounds = [];
    const [ca, cb] = [Math.min(c.pkd, c.pkf), Math.max(c.pkd, c.pkf)];
    const cls = pk => pk >= fa && pk <= fb ? 'f' : pk >= ca && pk <= cb ? 'c' : 'x';
    const STY = { f: { color: '#e11d48', weight: 5 }, c: { color: '#9aa3b2', weight: 5 }, x: { color: document.documentElement.dataset.theme === 'dark' ? '#e5e7eb' : '#111', weight: 3 } };
    const drawSplit = (pts, halo) => {
      for (const part of c.mode === 'carte' ? [{ k: 'f', pts }] : splitPK(pts, [fa, fb, ca, cb], cls)) {
        const ll = part.pts.map(p => [p[0], p[1]]);
        if (halo && part.k === 'f') L.polyline(ll, { color: '#fff', weight: STY.f.weight + 4, opacity: .9, interactive: false }).addTo(layers);
        L.polyline(ll, { ...STY[part.k], opacity: 1, interactive: false }).addTo(layers);
        if (part.k === 'f') bounds.push(...ll);
      }
    };
    const hasVoies = c.voies && c.voies.length;
    for (const l of c.contexte || []) {
      if (!(l[0] && l[0].length > 2)) { L.polyline(l, { color: '#111', weight: 3, interactive: false }).addTo(layers); continue; }
      if (!hasVoies) { drawSplit(l, false); continue; }
      let run = []; // seulement les morceaux hors chantier, sans relier les deux bouts
      for (const p of l) { if (cls(p[2]) === 'x') run.push(p); else { if (run.length > 1) L.polyline(run.map(q => [q[0], q[1]]), { ...STY.x, interactive: false }).addTo(layers); run = []; } }
      if (run.length > 1) L.polyline(run.map(q => [q[0], q[1]]), { ...STY.x, interactive: false }).addTo(layers);
    }
    if (hasVoies) for (const v of c.voies) drawSplit(v.pts, true);
    else for (const l of c.lines || []) drawSplit(l, true);
    if (showPoteaux) for (const p of c.poteaux || []) {
      const m = L.circleMarker([p[0], p[1]], { radius: 4, color: '#334155', weight: 1, fillColor: '#cbd5e1', fillOpacity: 1 }).addTo(layers);
      m.bindTooltip(p[2] ? 'Poteau ' + p[2] : 'Poteau (sans numéro)');
    }
    if (c.mode !== 'carte' && c.lines?.length) {
      // bornes kilométriques
      const span = cb - ca, step = span > 80 ? 5 : 1;
      for (let k = Math.ceil(ca / step) * step; k <= cb; k += step) {
        if (Math.abs(k - fa) < 0.05 || Math.abs(k - fb) < 0.05) continue;
        const p = pointAtPK(c.lines, k); if (p) L.marker(p, { icon: L.divIcon({ className: 'pk-km', html: String(k), iconSize: null }), interactive: false }).addTo(layers);
      }
      // hectomètres (repères tous les 100 m), visibles en zoomant
      hectoLayer.clearLayers();
      for (let h = Math.ceil(ca * 10); h <= Math.floor(cb * 10); h++) {
        if (h % 10 === 0) continue;
        const p = pointAtPK(c.lines, h / 10), p1 = pointAtPK(c.lines, h / 10 - 0.02), p2 = pointAtPK(c.lines, h / 10 + 0.02); if (!p) continue;
        const a = p1 && p2 ? Math.atan2((p2[1] - p1[1]) * Math.cos(p[0] * Math.PI / 180), p2[0] - p1[0]) * 180 / Math.PI : 0; // cap de la voie
        L.marker(p, { icon: L.divIcon({ className: 'pk-hm', html: `<i style="transform:rotate(${Math.round(a + 90)}deg)"></i><span>${Math.floor(h / 10)},${h % 10}</span>`, iconSize: [0, 0] }), interactive: false }).addTo(hectoLayer);
      }
      for (const pk of [fa, fb]) { const p = pointAtPK(c.lines, pk); if (p) L.marker(p, { icon: L.divIcon({ className: 'pk-label', html: 'PK ' + Data.fmtPK(pk), iconSize: null }), interactive: false }).addTo(layers); }
    }
    // filtres
    const cat = a => /Excel/.test(a.type) ? 'Autre' : /Passage à niveau/.test(a.type) ? 'PN' : /Chemin|Voie de service/.test(a.type) ? 'Chemin' : /^Route/.test(a.type) ? 'Pont / route' : 'Autre';
    const base = c.acces.filter(inF);
    const okS = a => !hideSt.has(a.statut), okT = a => fType === 'tous' || cat(a) === fType, okR = a => fSrc === 'tous' || a.sources.includes(fSrc);
    const km = a => isFinite(a.pk) ? String(Math.floor(a.pk)) : '?', okK = a => fPk === 'tous' || km(a) === fPk;
    const chips = (id, cur, vals, label, count, set) => {
      $(id).innerHTML = ['tous', ...vals].map(k => `<option value="${esc(k)}"${cur === k ? ' selected' : ''}>${k === 'tous' ? 'Tous' : esc(label(k))} (${count(k)})</option>`).join('');
      $(id).onchange = () => { set($(id).value); render(true); };
    };
    const SRC = { OSM: 'OpenStreetMap', SNCF: 'SNCF Open Data', Manuel: 'Ajout manuel', 'Référentiel': 'Mes accès confirmés', Excel: 'Mon Excel' };
    // statuts : un bouton afficher / masquer par statut, combinables, plus « Tout »
    const nSt = k => base.filter(a => a.statut === k && okT(a) && okR(a) && okK(a)).length;
    $('filters').innerHTML = `<button type="button" data-st="tout" class="${hideSt.size ? '' : 'on'}">Tout</button>` +
      Object.keys(STATUT).map(k => `<button type="button" data-st="${k}" class="st-${k} ${hideSt.has(k) ? 'off' : 'on'}" aria-pressed="${!hideSt.has(k)}">${STATUT[k]}&nbsp;<small>${nSt(k)}</small></button>`).join('');
    for (const b of $('filters').querySelectorAll('button')) b.onclick = () => { const k = b.dataset.st; if (k === 'tout') hideSt.clear(); else if (hideSt.has(k)) hideSt.delete(k); else hideSt.add(k); render(true); };
    chips('filtersType', fType, ['PN', 'Chemin', 'Pont / route', 'Autre'], k => k, k => base.filter(a => (k === 'tous' || cat(a) === k) && okS(a) && okR(a) && okK(a)).length, v => fType = v);
    const srcs = [...new Set(c.acces.flatMap(a => a.sources))];
    chips('filtersSrc', fSrc, srcs, k => SRC[k] || k, k => base.filter(a => (k === 'tous' || a.sources.includes(k)) && okS(a) && okT(a) && okK(a)).length, v => fSrc = v);
    const kms = [...new Set(base.map(km))].sort((x, y) => (x === '?') - (y === '?') || x - y);
    if (fPk !== 'tous' && !kms.includes(fPk)) fPk = 'tous';
    chips('filtersPk', fPk, kms, k => k === '?' ? 'sans PK' : `${k} → ${+k + 1}`, k => base.filter(a => (k === 'tous' || km(a) === k) && okS(a) && okT(a) && okR(a)).length, v => fPk = v);
    const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const q = norm($('qAcces').value.trim());
    const okQ = a => !q || norm(a.nom + ' ' + a.type + ' ' + (a.commentaire || '') + ' ' + (a.detail || '')).includes(q) || (isFinite(a.pk) && Data.fmtPK(a.pk).includes(q.replace(/\s/g, '')));
    const vis = base.filter(a => okS(a) && okT(a) && okR(a) && okK(a) && okQ(a));
    for (const a of vis) {
      L.circleMarker([a.lat, a.lon], { radius: 9, color: '#fff', weight: 2, fillColor: color(a.statut), fillOpacity: 1 }).addTo(layers).on('click', () => openAcces(a.key));
      bounds.push([a.lat, a.lon]);
    }
    zoneBounds = bounds;
    if (!keepView) zoomZone();
    // liste triée par PK
    const list = vis.slice().sort((x, y) => (isFinite(x.pk) ? x.pk : 1e9) - (isFinite(y.pk) ? y.pk : 1e9) || (x.dDep || 0) - (y.dDep || 0));
    const rev = c.mode !== 'carte' && c.pkd > c.pkf; if (rev) list.reverse();
    shownKeys = list.map(a => a.key); $('btnClearAll').hidden = !c.acces.length;
    $('accesList').innerHTML = list.length ? list.map(a => `<div class="card ${a.statut}" data-k="${esc(a.key)}">
      <div class="t"><span>${esc(a.nom)}</span><span class="pk">${isFinite(a.pk) ? (a.pkOfficiel !== undefined && isFinite(a.pkOfficiel) ? 'PK ' : 'PK ≈ ') + Data.fmtPK(a.pk) : ''}</span></div>
      <div class="s"><span class="badge ${a.statut}">${STATUT[a.statut]}</span>${coteOf(a, c) ? `<span class="badge cote">côté ${coteOf(a, c)}</span>` : ''}${a.sources.map(s => `<span class="badge src">${esc(s)}</span>`).join('')} ${esc(a.type)}${a.detail ? ' · ' + esc(a.detail) : ''}</div>
      ${a.portail || a.code || a.parking || (a.photos && a.photos.length) || a.commentaire ? `<div class="s">${a.portail ? '<span class="badge gate">Portail</span>' : ''}${a.code ? '<span class="badge gate">Code</span>' : ''}${a.parking ? `<span class="badge ${a.parking === 'facile' ? 'park-ok' : 'park-ko'}">Stationnement ${a.parking}</span>` : ''}${a.photos && a.photos.length ? `<span class="badge src">📷 ${a.photos.length}</span>` : ''}${a.commentaire ? '💬 ' + esc(a.commentaire) : ''}</div>` : ''}</div>`).join('')
      : `<div class="empty">${c.majRecherche ? 'Aucun accès dans ce filtre.' : 'Pas encore de recherche.'}</div>`;
    for (const el of $('accesList').querySelectorAll('.card')) el.onclick = () => openAcces(el.dataset.k);
  }

  async function save() { current.maj = Date.now(); await DB.put('chantiers', current); }

  /* ---------- Recherche ---------- */
  let searchId = 0, searching = false, lastProgress = 0;
  async function runSearch(auto) {
    const c = current; const msg = $('chMsg');
    if (!navigator.onLine) { msg.className = 'msg err'; msg.textContent = 'Pas de réseau : la recherche a besoin d\'internet. Tes données enregistrées restent consultables.'; return; }
    const my = ++searchId; searching = true; lastProgress = Date.now();
    const wanted = () => my === searchId && current === c;
    const btn = $('btnSearch'); btn.classList.add('busy'); msg.className = 'msg'; msg.textContent = '';
    btn.textContent = auto ? '⏳ Reprise de la recherche…' : '⏳ Recherche en cours…';
    try {
      let res;
      const step = t => { if (wanted()) { btn.textContent = '⏳ ' + t.replace(/…$/, '') + ' — appuie pour relancer'; lastProgress = Date.now(); } };
      if (c.mode === 'carte') { step('Recherche des accès dans OpenStreetMap…'); res = await Data.searchByBox(c.p1, c.p2, c.rayon); }
      else res = await Data.searchByPK(c, step, wanted);
      if (!wanted()) return; // une recherche plus récente a pris le relais
      // fusion : on garde le travail de l'utilisateur
      const ref = await DB.all('referentiel');
      const merged = c.acces.filter(a => !estAuto(a));
      const has = a => merged.find(m => m.key === a.key || Data.dist([m.lat, m.lon], [a.lat, a.lon]) < 20);
      let added = 0;
      for (const a of res.acces) { const m = has(a); if (m) { m.sources = [...new Set([...m.sources, ...a.sources])]; if (!isFinite(m.pk)) m.pk = a.pk; if (a.route && m.key === a.key && !(m.route && m.route.manuel) && !m.deplace) m.route = a.route; } else { merged.push(a); added++; } }
      // accès confirmés du référentiel situés dans la zone
      for (const r of ref) {
        const near = Data.nearestOnLines([r.lat, r.lon], res.lines.length ? res.lines : [[[r.lat, r.lon, NaN]]]);
        if (!res.lines.length || near.d > (c.rayon || 300)) continue;
        const m = has(r);
        if (m) { if (m.statut !== 'confirme') { m.statut = 'confirme'; m.commentaire = m.commentaire || r.commentaire; } }
        else merged.push({ ...r, pk: near.pk, sources: [...new Set([...(r.sources || []), 'Référentiel'])] });
      }
      c.acces = merged; c.lines = res.lines; c.contexte = res.contexte || []; c.voies = res.voies || []; c.poteaux = res.poteaux || []; c.nomLigne = res.nomLigne || c.nomLigne; c.majRecherche = Date.now();
      await save(); render(); majMeteo();
      msg.textContent = `${res.acces.length} accès trouvés (${added} nouveaux). Ils sont « À vérifier » : ce ne sont pas des accès autorisés.` + (res.pnCount === 0 && !res.hecto && c.mode !== 'carte' ? '\n(Aucun passage à niveau SNCF trouvé pour cette ligne : PK estimés d\'après le tracé.)' : '');
    } catch (e) {
      if (e.cancelled || !wanted()) return;
      msg.className = 'msg err';
      msg.textContent = 'Recherche impossible : ' + e.message + (c.mode !== 'carte' ? '\nTu peux aussi créer le chantier en définissant la zone sur la carte (bouton « Zone sur la carte »).' : '');
      if (c.mode !== 'carte' && !$('btnZone')) {
        const b = document.createElement('button'); b.id = 'btnZone'; b.className = 'btn'; b.textContent = 'Zone sur la carte';
        b.onclick = startZonePick; $('chMsg').after(b);
      }
    } finally { if (my === searchId) { searching = false; $('btnSearch').textContent = '↻ Relancer la recherche'; $('btnSearch').classList.remove('busy'); } }
  }
  $('btnSearch').onclick = () => runSearch();
  // Retour dans l'appli : si la recherche était figée (Android met l'appli en pause), on la reprend
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && searching && current && Date.now() - lastProgress > 15000) runSearch(true);
  });

  /* ---------- Retirer des accès d'un coup (avec confirmation) ---------- */
  $('btnClearAll').onclick = () => {
    const c = current, n = c.acces.length, conf = c.acces.filter(a => a.statut === 'confirme').length, ns = shownKeys.length;
    $('clearTxt').innerHTML = `Ce chantier a <b>${n} accès</b>${conf ? `, dont <b>${conf} confirmé${conf > 1 ? 's' : ''}</b>` : ''}.<br>Leurs portails, codes, commentaires et photos seront perdus. Les accès confirmés restent gardés dans tes accès connus, et une nouvelle recherche retrouvera les accès automatiques.`;
    $('clearShown').hidden = !ns || ns === n; $('clearShown').textContent = `Retirer seulement les ${ns} accès affichés (filtres)`;
    $('clearAll').textContent = `Retirer les ${n} accès`;
    $('dlgClear').showModal();
  };
  const clearDo = async keys => { const k = new Set(keys); const before = current.acces.length; current.acces = current.acces.filter(a => !k.has(a.key)); $('dlgClear').close(); await save(); render(true); toast(`${before - current.acces.length} accès retirés`); };
  $('clearAll').onclick = () => clearDo(current.acces.map(a => a.key));
  $('clearShown').onclick = () => clearDo(shownKeys);
  $('clearClose').onclick = $('clearCancel').onclick = () => $('dlgClear').close();

  /* ---------- Documents PDF du chantier (gardés dans l'appli, lisibles hors réseau) ---------- */
  const docsOf = async id => (await DB.all('docs')).filter(d => d.ch === id).sort((a, b) => (a.ordre ?? a.ajout) - (b.ordre ?? b.ajout));
  const taille = n => n > 1e6 ? (n / 1e6).toFixed(1).replace('.', ',') + ' Mo' : Math.max(1, Math.round(n / 1e3)) + ' ko';
  async function paintDocsBtn() { const n = current ? (await docsOf(current.id)).length : 0; $('btnDocs').textContent = '📎 Documents' + (n ? ` (${n})` : ''); }
  async function paintDocs() {
    const list = await docsOf(current.id), box = $('docList');
    box.innerHTML = list.length ? '' : '<div class="vide">Aucun PDF. Appuie sur + pour en ajouter un depuis ton téléphone.</div>';
    for (const d of list) {
      const row = document.createElement('div'); row.className = 'doc';
      row.dataset.id = d.id;
      row.innerHTML = `<span class="dgrip" title="Glisser pour changer l'ordre">⠿</span><div class="dn">📄 ${esc(d.nom)}<small>${taille(d.taille)} · ajouté le ${fmtDate(d.ajout)}${d.annots && d.annots.length ? ` · ✎ ${d.annots.length} annotation${d.annots.length > 1 ? 's' : ''}` : ''}${d.liens && d.liens.length ? ` · 🔗 ${d.liens.length} accès` : ''}</small></div><button type="button" class="btn">Ouvrir</button><button type="button" class="btn danger">Retirer</button>`;
      const [bo, br] = row.querySelectorAll('button');
      bo.onclick = () => PdfViewer.open(d.id);
      br.onclick = async () => {
        if (br.dataset.armed !== '1') { br.dataset.armed = '1'; br.textContent = 'Confirmer'; setTimeout(() => { br.dataset.armed = ''; br.textContent = 'Retirer'; }, 4000); return; }
        await DB.del('docs', d.id); toast('PDF retiré du chantier'); paintDocs(); paintDocsBtn();
      };
      box.appendChild(row);
    }
    // glisser-déposer : la poignée ⠿ déplace le PDF dans la liste
    for (const g of box.querySelectorAll('.dgrip')) g.onpointerdown = e => {
      e.preventDefault(); const row = g.closest('.doc'); g.setPointerCapture(e.pointerId);
      const y0 = e.clientY; row.classList.add('drag');
      g.onpointermove = ev => {
        row.style.transform = `translateY(${ev.clientY - y0}px)`;
        const rows = [...box.querySelectorAll('.doc')].filter(r => r !== row);
        for (const r of rows) r.classList.remove('dropb', 'dropa');
        const t = rows.find(r => { const b = r.getBoundingClientRect(); return ev.clientY < b.top + b.height / 2; });
        if (t) t.classList.add('dropb'); else if (rows.length) rows[rows.length - 1].classList.add('dropa');
        row._t = t || null;
      };
      g.onpointerup = g.onpointercancel = async () => {
        g.onpointermove = g.onpointerup = g.onpointercancel = null; row.classList.remove('drag'); row.style.transform = '';
        for (const r of box.querySelectorAll('.doc')) r.classList.remove('dropb', 'dropa');
        if (row._t !== undefined) { if (row._t) box.insertBefore(row, row._t); else box.appendChild(row); }
        delete row._t;
        const ids = [...box.querySelectorAll('.doc')].map(r => r.dataset.id), all = await DB.all('docs');
        for (const [i, id] of ids.entries()) { const d = all.find(x => x.id === id); if (d && d.ordre !== i) { d.ordre = i; await DB.put('docs', d); } }
      };
    };
  }
  $('btnDocs').onclick = async () => { await paintDocs(); $('dlgDocs').showModal(); };
  $('docsClose').onclick = () => $('dlgDocs').close();
  $('dlgDocs').addEventListener('dragover', e => { e.preventDefault(); $('dlgDocs').classList.add('dropping'); });
  $('dlgDocs').addEventListener('dragleave', e => { if (e.target === $('dlgDocs')) $('dlgDocs').classList.remove('dropping'); });
  $('dlgDocs').addEventListener('drop', e => { e.preventDefault(); $('dlgDocs').classList.remove('dropping'); addDocs([...e.dataTransfer.files]); });
  $('docIn').onchange = e => { const files = [...e.target.files]; e.target.value = ''; addDocs(files); };
  async function addDocs(files) {
    let n = 0;
    for (const f of files) {
      if (!/pdf$/i.test(f.type) && !/\.pdf$/i.test(f.name)) { toast(f.name + " n'est pas un PDF."); continue; }
      const blob = new Blob([await f.arrayBuffer()], { type: 'application/pdf' });
      await DB.put('docs', { id: uid(), ch: current.id, nom: f.name, taille: f.size, ajout: Date.now(), ordre: Date.now() + n, blob }); n++;
    }
    if (n) toast(n > 1 ? `${n} PDF ajoutés` : 'PDF ajouté');
    paintDocs(); paintDocsBtn();
  }
  const blobToData = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(b); });
  const docsExport = async list => Promise.all(list.map(async d => ({ id: d.id, ch: d.ch, nom: d.nom, taille: d.taille, ajout: d.ajout, data: await blobToData(d.blob), src: d.src ? await blobToData(d.src) : undefined, annots: d.annots, images: d.images, rot: d.rot, liens: d.liens, vue: d.vue, ordre: d.ordre })));
  const toPdfBlob = async u => new Blob([await (await fetch(u)).blob()], { type: 'application/pdf' });
  const docsImport = async list => { for (const d of list || []) { const { data, src, ...rest } = d; await DB.put('docs', { ...rest, blob: await toPdfBlob(data), src: src ? await toPdfBlob(src) : undefined }); } };
  PdfViewer.init({ DB, toast, uid, esc, fmtDate, fmtPK: Data.fmtPK, chantier: () => current, openAcces: async (ch, key) => { if (!current || current.id !== ch) await openChantier(ch); if ($('dlgDocs').open) $('dlgDocs').close(); if (!current.acces.some(x => x.key === key)) { toast('Cet accès n\'existe plus dans le chantier.'); return; } openAcces(key); }, onDocs: () => { if ($('dlgDocs').open) paintDocs(); paintDocsBtn(); } });

  /* ---------- Météo : 3 sources via Open-Meteo (Météo-France AROME/ARPEGE, ICON allemand, ECMWF européen) ---------- */
  const OM = 'https://api.open-meteo.com/v1/forecast?';
  const SOURCES = [{ id: 'meteofrance_seamless', nom: 'Météo-France', court: 'Météo-Fr.' }, { id: 'icon_seamless', nom: 'ICON (Allemagne)', court: 'ICON' }, { id: 'ecmwf_ifs025', nom: 'ECMWF (Europe)', court: 'ECMWF' }];
  const pad = n => String(n).padStart(2, '0');
  const jourIso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  function meteoPoints(c) {
    let pts = [];
    if (c.mode !== 'carte' && c.lines && c.lines.length) {
      const [fa, fb] = filtrePK(c);
      pts = fb - fa > 10 ? [pointAtPK(c.lines, fa + 1), pointAtPK(c.lines, fb - 1)] : [pointAtPK(c.lines, (fa + fb) / 2)];
    }
    pts = pts.filter(Boolean);
    if (!pts.length && zoneBounds.length) { const la = zoneBounds.map(p => p[0] ?? p.lat), lo = zoneBounds.map(p => p[1] ?? p.lng); pts = [[(Math.min(...la) + Math.max(...la)) / 2, (Math.min(...lo) + Math.max(...lo)) / 2]]; }
    return pts.filter(p => isFinite(p[0]) && isFinite(p[1]));
  }
  const q = p => `latitude=${p[0].toFixed(4)}&longitude=${p[1].toFixed(4)}&timezone=Europe%2FParis&forecast_days=3`;
  // Open-Meteo est parfois surchargé : 2 essais
  const omJSON = url => Data.getJSON(url, {}, 25000).catch(() => new Promise(r => setTimeout(r, 2000)).then(() => Data.getJSON(url, {}, 25000)));
  async function pointMeteo(p) {
    const [base, ...src] = await Promise.all([omJSON(OM + q(p) + '&hourly=visibility&daily=sunrise,sunset').catch(() => null),
      ...SOURCES.map(s => omJSON(OM + q(p) + '&hourly=temperature_2m,precipitation,weather_code,visibility&models=' + s.id).catch(() => null))]);
    const visDef = {}; if (base && base.hourly) base.hourly.time.forEach((t, i) => visDef[t] = base.hourly.visibility[i]);
    return { src: src.map(a => a && a.hourly ? a.hourly.time.map((t, i) => ({ t, temp: a.hourly.temperature_2m[i], pluie: a.hourly.precipitation[i] || 0, code: a.hourly.weather_code[i], vis: a.hourly.visibility?.[i] ?? visDef[t] })).filter(x => x.temp != null) : null),
      jours: base && base.daily ? base.daily.time.map((d, i) => ({ d, lever: base.daily.sunrise[i], coucher: base.daily.sunset[i] })) : [] };
  }
  // Zone > 10 km : pour chaque source, on garde le pire des 2 bouts
  function pire(hs) {
    const ok = hs.filter(Boolean); if (!ok.length) return null;
    return ok[0].map(x => { const all = ok.map(h => h.find(y => y.t === x.t)).filter(Boolean), vs = all.map(y => y.vis).filter(v => v != null);
      return { t: x.t, temp: all.reduce((s, y) => s + y.temp, 0) / all.length, tmin: Math.min(...all.map(y => y.temp)), tmax: Math.max(...all.map(y => y.temp)), pluie: Math.max(...all.map(y => y.pluie)), code: Math.max(...all.map(y => y.code ?? 0)), vis: vs.length ? Math.min(...vs) : null }; });
  }
  const brouil = x => x.code === 45 || x.code === 48 || (x.vis != null && x.vis < 1000);
  const brume = x => !brouil(x) && x.vis != null && x.vis < 5000;
  const neige = x => [71, 73, 75, 77, 85, 86].includes(x.code);
  const heure = t => +t.slice(11, 13);
  const plage = hs => { // heures regroupées en périodes : « 6 h–9 h, 14 h–17 h »
    const r = []; for (const h of hs.map(x => heure(x.t))) { const l = r[r.length - 1]; if (l && h <= l[1] + 1) l[1] = h; else r.push([h, h]); }
    return r.slice(0, 3).map(([a, b]) => `${a} h–${b + 1} h`).join(', ') + (r.length > 3 ? '…' : ''); };
  const mm = v => (Math.round(v * 10) / 10).toString().replace('.', ',');
  const ICO = { brouillard: '🌫', brume: '🌁' };
  const icone = x => neige(x) ? '❄' : x.pluie >= 0.1 ? '🌧' : brouil(x) ? ICO.brouillard : brume(x) ? ICO.brume : x.code <= 1 ? (heure(x.t) < 8 || heure(x.t) >= 18 ? '🌙' : '☀') : x.code === 2 ? '⛅' : '☁';
  // Pire scénario d'une journée, toutes sources confondues, avec le nombre de sources d'accord
  function resumeJour(m, jour, depuis) {
    const srcs = m.src.map(h => h && h.filter(x => x.t.slice(0, 10) === jour && (!depuis || x.t >= depuis))).filter(h => h && h.length);
    if (!srcs.length) return null;
    const n = srcs.length, tous = srcs.flat();
    const heures = [...new Set(tous.map(x => x.t))].sort();
    const at = (t, f) => srcs.some(h => h.some(x => x.t === t && f(x)));
    const pl = heures.filter(t => at(t, x => x.pluie >= 0.1)), br = heures.filter(t => at(t, brouil)), bm = heures.filter(t => at(t, brume));
    const tot = Math.max(...srcs.map(h => h.reduce((s, x) => s + x.pluie, 0)));
    const qui = f => srcs.filter(h => h.some(f)).length;
    const j = m.jours.find(x => x.d === jour) || {};
    return { n, tmin: Math.min(...tous.map(x => x.tmin ?? x.temp)), tmax: Math.max(...tous.map(x => x.tmax ?? x.temp)), tot,
      pl: pl.map(t => ({ t })), npl: qui(x => x.pluie >= 0.1), br: br.map(t => ({ t })), nbr: qui(brouil), bm: bm.map(t => ({ t })), nbm: qui(brume), neige: qui(neige),
      lever: (j.lever || '').slice(11, 16), coucher: (j.coucher || '').slice(11, 16) };
  }
  const accord = (k, n) => n > 1 ? ` (${k}/${n})` : '';
  function phrase(r) {
    const p = [r.pl.length ? `🌧 ${mm(r.tot)} mm ${plage(r.pl)}${accord(r.npl, r.n)}` : '☀ pas de pluie'];
    if (r.neige) p.push(`<span class="warn">❄ neige${accord(r.neige, r.n)}</span>`);
    if (r.br.length) p.push(`<span class="warn">${ICO.brouillard} brouillard ${plage(r.br)}${accord(r.nbr, r.n)}</span>`);
    if (r.bm.length && !r.br.length) p.push(`${ICO.brume} brume ${plage(r.bm)}${accord(r.nbm, r.n)}`);
    return p;
  }
  const nowKeys = () => { const now = new Date(), today = jourIso(now); return { now, today, hnow: `${today}T${pad(now.getHours())}:00` }; };
  function paintMeteo() {
    const c = current, b = $('meteo'); if (!c) return;
    const m = c.meteo; if (!m || !m.src) { b.hidden = true; return; }
    const { now, today, hnow } = nowKeys();
    let lib = "Aujourd'hui", r = now.getHours() < 20 ? resumeJour(m, today, hnow) : null;
    if (!r) { const d = new Date(now); d.setDate(d.getDate() + 1); lib = 'Demain'; r = resumeJour(m, jourIso(d)); }
    if (!r) { b.hidden = true; return; }
    const cur = lib !== 'Demain' && m.src.map(h => h && h.find(x => x.t === hnow)).find(Boolean);
    const parts = [`🌡 ${Math.round(r.tmin)}° → ${Math.round(r.tmax)}°${cur ? ` (maintenant ${Math.round(cur.temp)}°)` : ''}`, ...phrase(r)];
    if (r.lever) parts.push(`🌅 ${r.lever} → ${r.coucher}`);
    b.innerHTML = `<b>${lib}</b> · ${parts.join(' · ')}`;
    b.hidden = false;
  }
  let meteoBusy = false;
  async function majMeteo(force) {
    const c = current; if (!c || meteoBusy || !navigator.onLine) return paintMeteo();
    const pts = meteoPoints(c); if (!pts.length) return paintMeteo();
    const cle = pts.map(p => p.map(x => x.toFixed(3)).join(',')).join(';');
    if (!force && c.meteo && c.meteo.src && c.meteo.cle === cle && Date.now() - c.meteo.le < 3600e3) return paintMeteo();
    meteoBusy = true;
    try {
      const res = await Promise.all(pts.map(pointMeteo));
      const src = SOURCES.map((s, i) => pire(res.map(r => r.src[i])));
      if (src.some(Boolean) && current === c) { c.meteo = { src, jours: res[0].jours, le: Date.now(), cle, pts: pts.length }; await DB.put('chantiers', c); }
    } catch (e) { /* hors réseau : on garde la dernière prévision */ }
    finally { meteoBusy = false; }
    paintMeteo();
  }
  setInterval(() => { if (document.visibilityState === 'visible' && current && !$('vChantier').hidden) majMeteo(); }, 5 * 60e3);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && current && !$('vChantier').hidden) majMeteo(); });
  function paintMeteoJour(jour) {
    const m = current && current.meteo; if (!m || !m.src) return;
    const { today, hnow } = nowKeys();
    const idx = SOURCES.map((s, i) => i).filter(i => m.src[i]);
    const jours = [...new Set(idx.flatMap(i => m.src[i].map(x => x.t.slice(0, 10))))].filter(d => d >= today).slice(0, 3);
    if (!jours.includes(jour)) jour = jours[0];
    const lib = (d, k) => k === 0 && d === today ? "Aujourd'hui" : k === 1 ? 'Demain' : new Date(d + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long' }).replace(/^./, c => c.toUpperCase());
    const cell = x => x ? `<span class="mi">${icone(x)}</span>${x.pluie >= 0.1 ? `<span class="rain">${mm(x.pluie)}</span>` : ''} ${Math.round(x.temp)}°` : '–';
    const depuis = jour === today ? hnow : null;
    let html = `<div class="seg mjours">${jours.map((d, k) => `<button type="button" data-j="${d}" class="${d === jour ? 'on' : ''}">${lib(d, k)}</button>`).join('')}</div>`;
    const r = resumeJour(m, jour, depuis);
    if (r) {
      const heures = [...new Set(idx.flatMap(i => m.src[i].filter(x => x.t.slice(0, 10) === jour && (!depuis || x.t >= depuis)).map(x => x.t)))].sort();
      html += `<div class="mday"><b>${esc(new Date(jour + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }))}</b> · pire scénario<br>🌡 ${Math.round(r.tmin)}° → ${Math.round(r.tmax)}° · ${phrase(r).join(' · ')}${r.lever ? ` · 🌅 ${r.lever} → ${r.coucher}` : ''}</div>`;
      html += `<table class="mtab"><tr><th>Heure</th>${idx.map(i => `<th>${SOURCES[i].court}</th>`).join('')}</tr>` +
        heures.map(t => `<tr class="${t === hnow ? 'now' : ''}"><td>${heure(t)} h</td>${idx.map(i => `<td>${cell(m.src[i].find(x => x.t === t))}</td>`).join('')}</tr>`).join('') + '</table>';
    }
    $('mBody').innerHTML = html;
    for (const bt of $('mBody').querySelectorAll('[data-j]')) bt.onclick = () => paintMeteoJour(bt.dataset.j);
    $('mMeta').innerHTML = `🌧 pluie en mm sur l'heure · ${ICO.brouillard} brouillard (moins de 1 km) · ${ICO.brume} brume (1 à 5 km). (2/3) = nombre de sources d'accord. Sources : ${idx.map(i => SOURCES[i].nom).join(', ')}, via Open-Meteo. Mise à jour ${fmtDate(m.le)}${navigator.onLine ? '' : ' (hors connexion)'}.`;
  }
  $('meteo').onclick = () => {
    const m = current && current.meteo; if (!m || !m.src) return;
    const { now, today } = nowKeys(); let j = today;
    if (now.getHours() >= 20) { const d = new Date(now); d.setDate(d.getDate() + 1); j = jourIso(d); }
    paintMeteoJour(j); $('dlgMeteo').showModal();
  };
  $('meteoClose').onclick = () => $('dlgMeteo').close();

  function startZonePick() {
    const pts = [];
    $('map').classList.add('picking'); toast('Touche la carte au DÉBUT de ta zone, puis à la FIN.', 5000);
    map.setView(map.getCenter(), Math.max(map.getZoom(), 6));
    picking = async ll => {
      pts.push([ll.lat, ll.lng]); L.marker(ll).addTo(layers);
      if (pts.length === 2) {
        picking = null; $('map').classList.remove('picking');
        current.mode = 'carte'; current.p1 = pts[0]; current.p2 = pts[1];
        $('btnZone')?.remove(); await save(); runSearch();
      } else toast('Maintenant touche la FIN de la zone.');
    };
  }

  /* ---------- Ajout manuel ---------- */
  async function addManual(lat, lon) {
    const near = Data.nearestOnLines([lat, lon], current.lines?.length ? current.lines : [[[lat, lon, NaN]]]);
    const a = { key: 'man:' + uid(), lat, lon, type: 'Accès ajouté', nom: 'Nouvel accès', detail: '', sources: ['Manuel'], statut: 'averifier', pk: near.pk, modifie: true };
    current.acces.push(a); await save(); render(true); openAcces(a.key);
  }
  $('btnAddMap').onclick = () => {
    $('map').classList.add('picking'); toast('Touche la carte à l\'endroit de l\'accès.', 4000);
    picking = ll => { picking = null; $('map').classList.remove('picking'); addManual(ll.lat, ll.lng); };
  };
  $('btnAddHere').onclick = () => {
    if (!navigator.geolocation) return toast('Position non disponible sur ce téléphone.');
    toast('Recherche de ta position…');
    navigator.geolocation.getCurrentPosition(p => addManual(p.coords.latitude, p.coords.longitude), () => toast('Position refusée ou introuvable. Autorise la localisation.'), { enableHighAccuracy: true, timeout: 20000 });
  };

  /* ---------- Fiche accès ---------- */
  let dlgKey = null, dlgStatut = null, miniMap = null, miniMk = null, miniCar = null, dlgPos = null, dlgRoutePos = null, moveWhat = 'acc', dlgPark = '', phIdx = -1;
  const curAcces = () => current && current.acces.find(x => x.key === dlgKey);
  function paintPark() { for (const b of $('dPark').querySelectorAll('button')) b.classList.toggle('on', b.dataset.p === dlgPark); }
  for (const b of $('dPark').querySelectorAll('button')) b.onclick = () => { dlgPark = dlgPark === b.dataset.p ? '' : b.dataset.p; paintPark(); };
  $('dCode').onchange = () => { $('dCodeVal').hidden = !$('dCode').checked; if ($('dCode').checked) $('dCodeVal').focus(); };
  function paintPhotos(a) {
    $('dPhotosRow').hidden = !(a.photos && a.photos.length);
    $('dPhotos').innerHTML = (a.photos || []).map((p, i) => `<img src="${p}" data-i="${i}" alt="Photo ${i + 1}">`).join('');
    for (const im of $('dPhotos').querySelectorAll('img')) im.onclick = () => { phIdx = +im.dataset.i; $('phImg').src = im.src; $('dlgPhoto').showModal(); };
  }
  // réduit la photo (1280 px max) pour ne pas remplir le téléphone
  const shrink = file => new Promise((res, rej) => {
    const img = new Image(); img.onload = () => {
      const k = Math.min(1, 1280 / Math.max(img.width, img.height)), cv = document.createElement('canvas');
      cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k); cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(img.src); res(cv.toDataURL('image/jpeg', 0.72));
    }; img.onerror = rej; img.src = URL.createObjectURL(file);
  });

  // Partager : l'adresse, ou un lien Maps / Waze pour y aller en voiture
  $('dShare').onclick = () => { const a = curAcces(); if (!a) return; $('shInfo').textContent = a.nom + (isFinite(a.pk) ? ' · PK ' + Data.fmtPK(a.pk) : ''); $('dlgShare').showModal(); };
  $('shClose').onclick = () => $('dlgShare').close();
  async function adresseDe(lat, lon) {
    try {
      const j = await Data.getJSON(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=18&addressdetails=1&accept-language=fr`, {}, 10000);
      const d = j.address || {};
      const rue = [d.house_number, d.road || d.hamlet || d.locality].filter(Boolean).join(' ');
      const ville = [d.postcode, d.village || d.town || d.city || d.municipality].filter(Boolean).join(' ');
      return [rue, ville].filter(Boolean).join(', ') || j.display_name || '';
    } catch (e) { return ''; }
  }
  for (const b of $('dlgShare').querySelectorAll('[data-sh]')) b.onclick = async () => {
    const a = curAcces(); if (!a) return;
    const l = linksOf(a), cote = coteOf(a, current), q = a.route || a;
    const titre = [a.nom, [isFinite(a.pk) ? 'PK ' + Data.fmtPK(a.pk) : '', current.ligne ? 'ligne ' + current.ligne : '', cote ? 'côté ' + cote : ''].filter(Boolean).join(' · ')].join('\n');
    let corps;
    if (b.dataset.sh === 'adresse') {
      if (!navigator.onLine) return toast("Adresse indisponible hors connexion.");
      b.disabled = true; const ad = await adresseDe(q.lat.toFixed(6), q.lon.toFixed(6)); b.disabled = false;
      if (!ad) return toast("Adresse introuvable pour cet endroit.");
      corps = 'Adresse : ' + ad + (a.route ? ' (où se garer)' : '');
    } else corps = (b.dataset.sh === 'maps' ? 'Google Maps : ' + l.go : 'Waze : ' + l.waze);
    const text = titre + '\n' + corps;
    $('dlgShare').close();
    try { if (navigator.share) { await navigator.share({ title: a.nom, text }); return; } } catch (e) { if (e.name === 'AbortError') return; }
    location.href = 'https://wa.me/?text=' + encodeURIComponent(text);
  };
  $('phClose').onclick = () => $('dlgPhoto').close();
  $('phDel').onclick = async () => { const a = curAcces(); if (!a) return; a.photos.splice(phIdx, 1); await save(); paintPhotos(a); $('dlgPhoto').close(); toast('Photo supprimée'); };
  // liens d'un accès : itinéraire et Street View vers la route où se garer, carte et Imajnet sur l'accès
  function linksOf(a) {
    const l = Data.links(a.lat.toFixed(6), a.lon.toFixed(6));
    if (a.route) { const r = Data.links(a.route.lat.toFixed(6), a.route.lon.toFixed(6), a.route.cap); l.go = r.go; l.waze = r.waze; l.streetview = r.streetview; }
    if (a.imaj) l.imajnet = Data.links(a.imaj[0], a.imaj[1]).imajnet;
    return l;
  }
  const garer = a => a.route ? `🚗 Se garer : ${a.route.nom ? a.route.nom + ' (' + a.route.type + ')' : a.route.type} · ≈ ${a.route.aPied} m à pied jusqu'à la voie` : '';
  // liens de la fiche recalculés avec les positions déplacées mais pas encore enregistrées
  function liensProvisoires() {
    const a = curAcces(); if (!a) return;
    const acc = dlgPos ? { lat: dlgPos[0], lon: dlgPos[1] } : { lat: a.lat, lon: a.lon };
    let route = a.route ? { ...a.route } : null;
    if (route && dlgRoutePos) { route.lat = dlgRoutePos[0]; route.lon = dlgRoutePos[1]; }
    if (route && (dlgPos || dlgRoutePos) && Data.dist([route.lat, route.lon], [acc.lat, acc.lon]) > 3) { const k = Math.cos(route.lat * Math.PI / 180); route.cap = Math.round((Math.atan2((acc.lon - route.lon) * k, acc.lat - route.lat) * 180 / Math.PI + 360) % 360); }
    const l = linksOf({ ...a, ...acc, route });
    for (const [id, h] of [['lView', l.view], ['lGo', l.go], ['lWaze', l.waze], ['lSV', l.streetview], ['lImaj', l.imajnet]]) if ($(id).href) $(id).href = h;
  }
  function openAcces(key) {
    const a = current.acces.find(x => x.key === key); if (!a) return;
    dlgKey = key; dlgStatut = a.statut;
    $('dTitle').textContent = a.nom;
    $('dMeta').textContent = [a.type, isFinite(a.pk) ? 'PK ' + (isFinite(a.pkOfficiel) ? '' : '≈ ') + Data.fmtPK(a.pk) : '', coteOf(a, current) ? 'côté ' + coteOf(a, current) : '', 'Source : ' + a.sources.join(', '), a.detail, a.lat.toFixed(6) + ', ' + a.lon.toFixed(6)].filter(Boolean).join(' · ');
    const l = linksOf(a);
    // lien indisponible : bouton grisé et non cliquable
    const setL = (id, href) => { const e = $(id); if (href) { e.href = href; e.classList.remove('off'); e.removeAttribute('aria-disabled'); } else { e.removeAttribute('href'); e.classList.add('off'); e.setAttribute('aria-disabled', 'true'); } };
    setL('lView', l.view); setL('lGo', l.go); setL('lWaze', l.waze); setL('lSV', a.sansSV ? '' : l.streetview); setL('lImaj', l.imajnet);
    $('dGarer').textContent = garer(a); $('dGarer').hidden = !a.route;
    // geo: (Android) ouvre Google Maps centré sur l'accès et y cherche le lieu
    const near = q => `geo:${a.lat.toFixed(6)},${a.lon.toFixed(6)}?z=15&q=${encodeURIComponent(q)}`;
    $('nResto').href = near('restaurant'); $('nBoul').href = near('boulangerie'); $('nHotel').href = near('hôtel');
    $('dNom').value = a.nom; $('dCom').value = a.commentaire || ''; $('dPortail').checked = !!a.portail;
    $('dCode').checked = !!a.code; $('dCodeVal').value = a.code || ''; $('dCodeVal').hidden = !a.code;
    dlgPark = a.parking || ''; paintPark(); paintPhotos(a);
    $('dDocs').hidden = true; $('dDocs').innerHTML = '';
    PdfViewer.liensDe(a.key, current.id).then(ls => {
      if (!ls.length || dlgKey !== a.key) return;
      $('dDocs').innerHTML = ls.map((l, i) => `<span class="ddoc"><button type="button" data-i="${i}">${l.pt ? '📍' : '📄'} ${esc(l.nom.replace(/\.pdf$/i, ''))} · p. ${l.page + 1}${l.pt ? ' (point)' : ''}</button><button type="button" class="ddel" data-r="${i}" title="${l.pt ? 'Retirer ce point du PDF' : 'Retirer ce lien'}">✕</button></span>`).join('') + ls.flatMap(l => l.notes.map(n => `<div class="dnote">💬 ${esc(n)} <small>(${esc(l.nom.replace(/\.pdf$/i, ''))} p. ${l.page + 1})</small></div>`)).join('');
      for (const b of $('dDocs').querySelectorAll('[data-i]')) b.onclick = () => { const l = ls[+b.dataset.i]; PdfViewer.open(l.id, { page: l.page, pt: l.pt }); };
      for (const b of $('dDocs').querySelectorAll('[data-r]')) b.onclick = async () => {
        const l = ls[+b.dataset.r]; if (!confirm(l.pt ? `Retirer le point de cet accès du PDF « ${l.nom} » (page ${l.page + 1}) ?` : `Retirer le lien vers la page ${l.page + 1} de « ${l.nom} » ?`)) return;
        await PdfViewer.retirerLien(l, a.key); toast(l.pt ? 'Point retiré du PDF' : 'Lien retiré'); b.closest('.ddoc').remove(); if (!$('dDocs').querySelector('.ddoc')) $('dDocs').hidden = true;
      };
      $('dDocs').hidden = false;
    });
    paintSeg(); $('dlg').returnValue = ''; $('dlg').showModal();
    if (!miniMap) {
      miniMap = L.map('dMap', { zoomControl: false, attributionControl: true }); satLayer().addTo(miniMap);
      miniMk = L.marker([0, 0], { draggable: true, icon: L.divIcon({ className: 'acc-mk', html: '<i></i>', iconSize: [30, 30] }) }).addTo(miniMap);
      miniMk.on('dragend', () => { const p = miniMk.getLatLng(); dlgPos = [p.lat, p.lng]; $('dMoved').hidden = false; liensProvisoires(); });
      // sur téléphone : choisir ce qu'on déplace (📍 ou 🚗) puis toucher la carte à la bonne place
      const Mv = L.Control.extend({ options: { position: 'topleft' }, onAdd() {
        const d = L.DomUtil.create('div', 'mv-ctl'); d.innerHTML = '<span>Toucher pour placer :</span><button type="button" data-m="acc" class="on">📍 Accès</button><button type="button" data-m="car">🚗 Garer</button>';
        L.DomEvent.disableClickPropagation(d);
        for (const b of d.querySelectorAll('button')) b.onclick = () => { moveWhat = b.dataset.m; for (const x of d.querySelectorAll('button')) x.classList.toggle('on', x === b); };
        return d; } });
      new Mv().addTo(miniMap);
      miniMap.on('click', e => {
        if (moveWhat === 'car' && miniCar) { miniCar.setLatLng(e.latlng); dlgRoutePos = [e.latlng.lat, e.latlng.lng]; }
        else { miniMk.setLatLng(e.latlng); dlgPos = [e.latlng.lat, e.latlng.lng]; }
        $('dMoved').hidden = false; liensProvisoires();
      });
    }
    dlgPos = null; dlgRoutePos = null; $('dMoved').hidden = true;
    { const ctl = $('dMap').querySelector('.mv-ctl'); if (ctl) { moveWhat = 'acc'; for (const x of ctl.querySelectorAll('button')) x.classList.toggle('on', x.dataset.m === 'acc'); ctl.querySelector('[data-m=car]').hidden = !a.route; } }
    miniMap.invalidateSize(); miniMk.setLatLng([a.lat, a.lon]);
    if (miniCar) { miniCar.remove(); miniCar = null; }
    if (a.route) {
      miniCar = L.marker([a.route.lat, a.route.lon], { draggable: true, icon: L.divIcon({ className: 'car-mk', html: '🚗', iconSize: [30, 30] }) }).addTo(miniMap);
      miniCar.on('dragend', () => { const p = miniCar.getLatLng(); dlgRoutePos = [p.lat, p.lng]; $('dMoved').hidden = false; liensProvisoires(); });
    }
    if (a.route && Data.dist([a.lat, a.lon], [a.route.lat, a.route.lon]) > 8) miniMap.fitBounds([[a.lat, a.lon], [a.route.lat, a.route.lon]], { padding: [30, 30], maxZoom: 18 });
    else miniMap.setView([a.lat, a.lon], 18);
    setTimeout(() => miniMap.invalidateSize(), 100);
  }
  function paintSeg() { $('dStatut').value = dlgStatut; $('dStatut').className = 'st-' + dlgStatut; }
  $('dStatut').onchange = () => { dlgStatut = $('dStatut').value; paintSeg(); };
  $('dlg').addEventListener('close', async () => {
    if ($('dlg').returnValue !== 'save') return;
    const a = current.acces.find(x => x.key === dlgKey); if (!a) return;
    a.nom = $('dNom').value.trim() || a.nom; a.commentaire = $('dCom').value.trim(); a.portail = $('dPortail').checked; a.code = $('dCode').checked ? ($('dCodeVal').value.trim() || '?') : ''; a.parking = dlgPark;
    const was = a.statut; a.statut = dlgStatut; a.modifie = true; a.majLe = Date.now();
    if (dlgPos) { // accès déplacé à la main sur la vue satellite
      a.lat = +dlgPos[0].toFixed(6); a.lon = +dlgPos[1].toFixed(6); a.deplace = true; delete a.pkOfficiel;
      if (current.lines && current.lines.length) { const n = Data.nearestOnLines([a.lat, a.lon], current.lines); if (isFinite(n.pk)) a.pk = n.pk; }
    }
    if (dlgRoutePos && a.route) { a.route = { ...a.route, lat: +dlgRoutePos[0].toFixed(6), lon: +dlgRoutePos[1].toFixed(6), manuel: true }; }
    if ((dlgPos || dlgRoutePos) && a.route) { // cap Street View vers l'accès et marche recalculés
      const d = Data.dist([a.route.lat, a.route.lon], [a.lat, a.lon]);
      if (d > 3) { const k = Math.cos(a.route.lat * Math.PI / 180); a.route.cap = Math.round((Math.atan2((a.lon - a.route.lon) * k, a.lat - a.route.lat) * 180 / Math.PI + 360) % 360); a.route.aPied = Math.round(d); }
    }
    if (a.statut === 'confirme') await DB.put('referentiel', { key: a.key, lat: a.lat, lon: a.lon, nom: a.nom, type: a.type, commentaire: a.commentaire, portail: a.portail, code: a.code, parking: a.parking, pk: a.pk, sources: a.sources, statut: 'confirme', ligne: current.ligne, confirmeLe: Date.now() });
    else if (was === 'confirme') await DB.del('referentiel', a.key);
    await save(); render(true); toast('Enregistré');
  });
  $('dDel').onclick = async () => {
    current.acces = current.acces.filter(x => x.key !== dlgKey);
    $('dlg').close('cancel'); await save(); render(true); toast('Accès retiré');
  };

  /* ---------- Export / sauvegarde ---------- */
  $('btnCsv').onclick = () => {
    const c = current, sep = ';';
    const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const rows = [['Nom', 'Type', 'PK', 'Côté', 'Statut', 'Sources', 'Portail', 'Code', 'Stationnement', 'Commentaire', 'Latitude', 'Longitude', 'Se garer', 'À pied jusqu\'à la voie (m)', 'Google Maps', 'Itinéraire Maps', 'Waze', 'Street View', 'Imajnet']];
    for (const a of c.acces.slice().sort((x, y) => (x.pk || 0) - (y.pk || 0))) {
      const l = linksOf(a);
      rows.push([a.nom, a.type, isFinite(a.pk) ? Data.fmtPK(a.pk) : '', coteOf(a, c), STATUT[a.statut], a.sources.join(', '), a.portail ? 'oui' : 'non', a.code || '', a.parking || '', a.commentaire || '',  a.lat.toFixed(6).replace('.', ','), a.lon.toFixed(6).replace('.', ','), a.route ? (a.route.nom || a.route.type) : '', a.route ? a.route.aPied : '', l.view, l.go, l.waze, l.streetview, l.imajnet]);
    }
    download(c.nom.replace(/[^\w\- ]+/g, '_') + '.csv', '﻿' + rows.map(r => r.map(q).join(sep)).join('\r\n'), 'text/csv;charset=utf-8');
  };
  $('btnDelCh').onclick = async () => {
    const b = $('btnDelCh');
    if (b.dataset.armed !== '1') { b.dataset.armed = '1'; toast('Appuie encore sur la corbeille pour supprimer ce chantier.', 4000); setTimeout(() => b.dataset.armed = '', 4000); return; }
    b.dataset.armed = '';
    for (const d of await docsOf(current.id)) await DB.del('docs', d.id);
    await DB.del('chantiers', current.id); toast('Chantier supprimé'); home();
  };
  $('title').onclick = () => {
    if (!current) return;
    const c = current, f = $('editCh');
    f.nom.value = c.nom; f.ligne.value = c.ligne || ''; f.pkd.value = c.mode === 'carte' ? '' : Data.fmtPK(c.pkd); f.pkf.value = c.mode === 'carte' ? '' : Data.fmtPK(c.pkf); f.rayon.value = String(c.rayon || 300);
    for (const el of f.querySelectorAll('.pkonly')) el.hidden = c.mode === 'carte';
    $('editMsg').hidden = true; $('dlgCh').showModal();
  };
  $('chClose').onclick = () => $('dlgCh').close();
  $('qAcces').oninput = () => render(true);
  $('btnDup').onclick = async () => {
    const c = JSON.parse(JSON.stringify(current));
    c.id = uid(); c.nom = current.nom + ' (copie)'; c.cree = c.maj = Date.now();
    await DB.put('chantiers', c); $('dlgCh').close(); toast('Chantier dupliqué : modifie son nom et ses PK en appuyant sur le titre.', 5000);
    openChantier(c.id, true);
  };
  const paintTheme = () => { const d = document.documentElement.dataset.theme === 'dark'; $('btnTheme').textContent = d ? '☀' : '◐'; document.querySelector('meta[name=theme-color]').content = d ? '#0f172a' : '#14213d'; };
  $('btnTheme').onclick = () => {
    const d = document.documentElement.dataset.theme !== 'dark';
    if (d) document.documentElement.dataset.theme = 'dark'; else delete document.documentElement.dataset.theme;
    try { localStorage.setItem('theme', d ? 'dark' : 'light'); } catch (e) {}
    paintTheme(); if (current) render(true);
  };
  paintTheme();
  $('btnInfo').onclick = () => $('dlgInfo').showModal();
  $('infoClose').onclick = () => $('dlgInfo').close();
  $('editCh').onsubmit = async e => {
    e.preventDefault();
    const c = current, f = e.target, m = $('editMsg'); const err = t => { m.textContent = t; m.hidden = false; };
    const nom = f.nom.value.trim(); if (!nom) return err('Donne un nom au chantier.');
    let geo = +f.rayon.value !== (c.rayon || 300);
    if (c.mode !== 'carte') {
      const ligne = f.ligne.value.replace(/\D/g, ''), pkd = Data.parsePK(f.pkd.value), pkf = Data.parsePK(f.pkf.value);
      if (ligne.length !== 6) return err('Le code ligne doit faire 6 chiffres.');
      if (!isFinite(pkd) || !isFinite(pkf)) return err('PK non compris (ex : 75+200).');
      if (ligne !== c.ligne || pkd !== c.pkd || pkf !== c.pkf) geo = true;
      c.ligne = ligne; c.pkd = pkd; c.pkf = pkf;
    }
    c.nom = nom; c.rayon = +f.rayon.value;
    if (geo) { c.lines = []; c.contexte = []; c.voies = []; c.majRecherche = null; delete c.fpkd; delete c.fpkf; }
    await save(); $('dlgCh').close(); toast(geo ? 'Chantier modifié : nouvelle recherche…' : 'Chantier modifié');
    if (geo) openChantier(c.id, true); else { $('title').textContent = c.nom; render(true); }
  };
  $('btnOffline').onclick = async () => {
    const c = current, btn = $('btnOffline');
    const pts = (c.voies && c.voies.length ? c.voies.flatMap(v => v.pts) : (c.lines || []).flat()).concat(c.acces.map(a => [a.lat, a.lon]));
    if (!pts.length) return toast('Lance d\'abord une recherche.');
    if (!navigator.onLine) return toast('Il faut du réseau pour télécharger la carte.');
    const t2 = (lat, lon, z) => { const n = 2 ** z, x = Math.floor((lon + 180) / 360 * n), r = lat * Math.PI / 180; return [x, Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n)]; };
    const urls = new Set();
    const add = (z, tpl) => { const set = new Set(); for (const p of pts) { const [x, y] = t2(p[0], p[1], z); for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) set.add((x + dx) + '/' + (y + dy)); } for (const k of set) { const [x, y] = k.split('/'); urls.add(tpl.replace('{z}', z).replace('{x}', x).replace('{y}', y)); } };
    for (let z = 12; z <= 17; z++) add(z, 'https://tile.openstreetmap.org/{z}/{x}/{y}.png');
    for (let z = 15; z <= 18; z++) add(z, 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}');
    const list = [...urls].slice(0, 4000); let done = 0, ko = 0;
    btn.disabled = true;
    const worker = async () => { while (list.length) { const u = list.shift(); try { await fetch(u, { mode: 'no-cors' }); } catch (e) { ko++; } done++; if (done % 10 === 0) btn.textContent = `Téléchargement… ${done}/${urls.size}`; } };
    await Promise.all([worker(), worker(), worker(), worker()]);
    btn.disabled = false; btn.textContent = 'Télécharger la carte pour le hors réseau';
    toast(ko ? `Carte téléchargée (${ko} morceaux manquants).` : 'Carte de la zone disponible hors réseau (plan et satellite).', 5000);
  };
  $('btnExpCh').onclick = async () => {
    const data = { app: 'acces-chantier', version: 1, date: new Date().toISOString(), chantiers: [current], referentiel: [], docs: await docsExport(await docsOf(current.id)) };
    download('chantier-' + current.nom.replace(/[^\w\- ]+/g, '_') + '.json', JSON.stringify(data), 'application/json');
  };
  $('fileImpCh').onchange = e => restoreFile(e, true);
  const loadXLSX = () => window.XLSX ? Promise.resolve() : new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'vendor/xlsx.mini.min.js'; s.onload = res; s.onerror = () => rej(new Error('lecteur Excel non chargé (réseau ?)')); document.head.appendChild(s); });
  // lit un tableau Excel : chaque ligne avec un lien Maps ou Imajnet devient un accès confirmé
  function parseXls(buf) {
    const wb = XLSX.read(buf, { type: 'array' }), out = [];
    const coord = (s, re) => { const m = String(s || '').match(re); return m ? [+m[1], +m[2]] : null; };
    const fromMaps = s => coord(s, /@(-?\d+\.\d+),(-?\d+\.\d+)/) || coord(s, /dir\/+(-?\d+\.\d+),(-?\d+\.\d+)/) || coord(s, /[?&](?:query|q|destination|ll)=(-?\d+\.\d+)(?:,|%2C)(-?\d+\.\d+)/i);
    const fromImaj = s => coord(s, /loc=(-?\d+\.\d+),(-?\d+\.\d+)/);
    for (const name of wb.SheetNames) {
      const ws = wb.Sheets[name]; if (!ws['!ref']) continue;
      const R = XLSX.utils.decode_range(ws['!ref']);
      const cell = (r, c) => ws[XLSX.utils.encode_cell({ r, c })];
      const txt = (r, c) => { const x = cell(r, c); return x ? String(x.w ?? x.v ?? '').trim() : ''; };
      const link = (r, c) => { const x = cell(r, c); return x ? ((x.l && x.l.Target) || (/^https?:/.test(String(x.v)) ? String(x.v) : '')) : ''; };
      let hr = -1, cols = {};
      for (let r = R.s.r; r <= Math.min(R.e.r, R.s.r + 30) && hr < 0; r++) for (let c = R.s.c; c <= R.e.c; c++) {
        const t = txt(r, c).toLowerCase().replace(/\s+/g, ' ');
        if (/maps/.test(t)) cols.maps = c; if (/imajnet/.test(t)) cols.imaj = c; if (/adresse/.test(t)) cols.adr = c;
        if (/support/.test(t)) cols.sup = c; if (/^voie$/.test(t)) cols.voie = c;
        if (cols.maps !== undefined || cols.imaj !== undefined) hr = r;
      }
      for (let r = (hr < 0 ? R.s.r : hr + 1); r <= R.e.r; r++) {
        let pos = null, imaj = null, label = '';
        if (cols.maps !== undefined) { pos = fromMaps(link(r, cols.maps)); label = txt(r, cols.maps).replace(/\s*-\s*Google Maps.*$/i, ''); }
        if (cols.imaj !== undefined) imaj = fromImaj(link(r, cols.imaj));
        if (hr < 0) for (let c = R.s.c; c <= R.e.c && !pos; c++) { pos = fromMaps(link(r, c)); imaj = imaj || fromImaj(link(r, c)); }
        pos = pos || imaj; if (!pos) continue;
        const adr = cols.adr !== undefined ? txt(r, cols.adr) : '';
        const sup = cols.sup !== undefined ? txt(r, cols.sup) : '', voie = cols.voie !== undefined ? txt(r, cols.voie).toUpperCase() : '';
        const nom = adr && adr !== 'None' ? adr : (label && !/^accès$/i.test(label) ? label : 'Accès (Excel)');
        const com = sup ? 'Support ' + sup + (voie ? ' (' + voie + ')' : '') : '';
        const dup = out.find(o => Data.dist([o.lat, o.lon], pos) < 15);
        if (dup) { if (com && !dup.commentaire.includes(com)) dup.commentaire += (dup.commentaire ? ' ; ' : '') + com; continue; }
        out.push({ key: 'xls:' + pos[0].toFixed(6) + ',' + pos[1].toFixed(6), lat: pos[0], lon: pos[1], type: 'Accès (Excel)', nom, detail: '', sources: ['Excel'], statut: 'confirme', commentaire: com, cote: /^V\d+$/.test(voie) ? voie : '', imaj, modifie: true });
      }
    }
    return out;
  }
  $('fileXls').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      await loadXLSX();
      const list = parseXls(new Uint8Array(await f.arrayBuffer()));
      if (!list.length) return toast('Aucun lien Maps ou Imajnet avec des coordonnées trouvé dans ce fichier.', 5000);
      const c = current, ref = (c.lines || []).concat(c.contexte || []).filter(l => l[0] && l[0].length > 2);
      let added = 0, merged = 0;
      for (const x of list) {
        await DB.put('referentiel', { ...x, ligne: c.ligne, confirmeLe: Date.now() });
        const n = ref.length ? Data.nearestOnLines([x.lat, x.lon], ref) : { d: 0, pk: NaN };
        if (c.mode !== 'carte' && !(n.d <= (c.rayon || 300) + 100)) continue;
        const m = c.acces.find(a => Data.dist([a.lat, a.lon], [x.lat, x.lon]) < 40);
        if (m) { m.statut = 'confirme'; m.sources = [...new Set([...m.sources, 'Excel'])]; m.commentaire = m.commentaire || x.commentaire; m.imaj = m.imaj || x.imaj; m.cote = m.cote || x.cote; m.modifie = true; merged++; }
        else { c.acces.push({ ...x, pk: n.pk }); added++; }
      }
      await save(); $('dlgCh').close(); render(true);
      toast(`${list.length} accès lus dans l'Excel : ${merged} confirment des accès trouvés, ${added} ajoutés à ce chantier.`, 6000);
    } catch (err) { toast('Import Excel impossible : ' + err.message, 6000); }
  };
  $('btnBackup').onclick = async () => {
    const data = { app: 'acces-chantier', version: 1, date: new Date().toISOString(), chantiers: await DB.all('chantiers'), referentiel: await DB.all('referentiel'), docs: await docsExport(await DB.all('docs')) };
    download('sauvegarde-acces-chantier-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify(data), 'application/json');
  };
  $('fileRestore').onchange = e => restoreFile(e);
  async function restoreFile(e, fromCh) {
    const file = e.target.files[0]; if (!file) return;
    try {
      const d = JSON.parse(await file.text());
      if (d.app !== 'acces-chantier') throw new Error('fichier non reconnu');
      for (const c of d.chantiers || []) await DB.put('chantiers', c);
      for (const r of d.referentiel || []) await DB.put('referentiel', r);
      await docsImport(d.docs);
      toast(`Importé : ${(d.chantiers || []).length} chantier(s), ${(d.referentiel || []).length} accès confirmé(s)${d.docs && d.docs.length ? `, ${d.docs.length} PDF` : ''}.`, 5000);
      if (fromCh) $('dlgCh').close();
      home();
    } catch (err) { toast('Import impossible : ' + err.message, 5000); }
    e.target.value = '';
  }

  /* ---------- Réseau & hors connexion ---------- */
  const net = () => { $('net').classList.toggle('off', !navigator.onLine); $('net').title = navigator.onLine ? 'Connecté' : 'Hors connexion'; };
  addEventListener('online', net); addEventListener('offline', net); net();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  migrerStatuts().catch(() => {}).then(() => home());
}
