/* Interface : chantiers, liste des accès, carte, sauvegarde. */
'use strict';
{
  /* ---------- Stockage IndexedDB ---------- */
  const DB = (() => {
    let dbp;
    const open = () => dbp || (dbp = new Promise((res, rej) => {
      const r = indexedDB.open('acces-chantier', 1);
      r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('chantiers', { keyPath: 'id' }); d.createObjectStore('referentiel', { keyPath: 'key' }); };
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

  let current = null, map = null, layers = null, filter = 'tous', picking = null;

  /* ---------- Navigation ---------- */
  function show(view, title) {
    for (const v of ['vHome', 'vNew', 'vChantier']) $(v).hidden = v !== view;
    $('btnBack').hidden = view === 'vHome';
    $('title').textContent = title || 'Accès chantier';
    window.scrollTo(0, 0);
  }
  $('btnBack').onclick = () => { history.length > 1 && location.hash ? history.back() : home(); };
  window.addEventListener('popstate', () => { if (!location.hash) home(true); });

  /* ---------- Accueil ---------- */
  async function home(fromPop) {
    if (!fromPop && location.hash) history.replaceState(null, '', location.pathname);
    show('vHome'); current = null;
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
  async function openChantier(id, replace) {
    const c = (await DB.all('chantiers')).find(x => x.id === id); if (!c) return home();
    current = c;
    history[replace ? 'replaceState' : 'pushState'](null, '', '#chantier');
    show('vChantier', c.nom);
    $('chMsg').textContent = ''; filter = 'tous';
    searchId++; searching = false; $('btnSearch').textContent = '↻ Relancer la recherche';
    initMap(); render();
    if (!c.majRecherche) runSearch(); // recherche jamais terminée (appli fermée pendant la recherche…)
  }

  function initMap() {
    if (!map) {
      map = L.map('map', { zoomControl: true });
      const plan = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
      L.control.layers({ 'Plan': plan, 'Satellite': satLayer() }, null, { position: 'topleft' }).addTo(map);
      layers = L.layerGroup().addTo(map);
      const Zoom = L.Control.extend({ options: { position: 'topright' }, onAdd() {
        const b = L.DomUtil.create('button', 'zoom-zone'); b.type = 'button'; b.textContent = '⤢'; b.setAttribute('aria-label', 'Voir toute la zone du chantier'); b.title = 'Voir toute la zone du chantier';
        L.DomEvent.disableClickPropagation(b); b.onclick = () => zoomZone(); return b; } });
      new Zoom().addTo(map);
      map.on('click', e => { if (picking) picking(e.latlng); });
    }
    setTimeout(() => map.invalidateSize(), 50);
  }

  const color = s => ({ confirme: '#1d8a4b', probable: '#d97706', averifier: '#5b6b88' }[s] || '#5b6b88');
  const satLayer = () => L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 20, maxNativeZoom: 19, attribution: 'Imagerie © Esri' });
  let zoneBounds = [], keepView = false;
  function zoomZone() { if (zoneBounds.length) map.fitBounds(zoneBounds, { padding: [24, 24] }); else map.setView([46.6, 2.4], 5); }
  function render(keep) {
    keepView = !!keep;
    const c = current; if (!c) return;
    $('chInfo').innerHTML = (c.mode === 'carte' ? 'Zone définie sur la carte' : `Ligne <b>${esc(c.ligne)}</b>${c.nomLigne ? ' (' + esc(c.nomLigne) + ')' : ''} · PK <b>${Data.fmtPK(c.pkd)}</b> → <b>${Data.fmtPK(c.pkf)}</b>`) +
      `<br><span class="hint">Dernière recherche : ${fmtDate(c.majRecherche)}${navigator.onLine ? '' : ' · hors connexion : données enregistrées affichées'}</span>`;
    // carte
    layers.clearLayers();
    const bounds = [];
    // grisé autour de la zone du chantier
    const zl = (c.lines || []).flat();
    if (zl.length) {
      const lat = zl.map(p => p[0]), lon = zl.map(p => p[1]);
      const m = 0.004, s = Math.min(...lat) - m, n = Math.max(...lat) + m, w = Math.min(...lon) - m * 1.5, e = Math.max(...lon) + m * 1.5;
      L.polygon([[[-85, -180], [-85, 180], [85, 180], [85, -180]], [[s, w], [s, e], [n, e], [n, w]]], { stroke: false, fillColor: '#1f2937', fillOpacity: .45, interactive: false }).addTo(layers);
    }
    for (const l of c.contexte || []) L.polyline(l, { color: '#111', weight: 3, opacity: .9, interactive: false }).addTo(layers);
    for (const l of c.lines || []) {
      const ll = l.map(p => [p[0], p[1]]);
      L.polyline(ll, { color: '#fff', weight: 10, opacity: .9 }).addTo(layers);
      L.polyline(ll, { color: '#e11d48', weight: 6, opacity: 1 }).addTo(layers);
      bounds.push(...ll);
    }
    if (c.mode !== 'carte' && c.lines?.length) {
      const all = c.lines.flat(), ends = [all.reduce((m, p) => p[2] < m[2] ? p : m), all.reduce((m, p) => p[2] > m[2] ? p : m)];
      for (const p of ends) L.marker([p[0], p[1]], { icon: L.divIcon({ className: 'pk-label', html: 'PK ' + Data.fmtPK(p[2]), iconSize: null }) }).addTo(layers);
    }
    for (const a of c.acces) {
      L.circleMarker([a.lat, a.lon], { radius: 9, color: '#fff', weight: 2, fillColor: color(a.statut), fillOpacity: 1 }).addTo(layers).on('click', () => openAcces(a.key));
      bounds.push([a.lat, a.lon]);
    }
    zoneBounds = bounds;
    if (!keepView) zoomZone();
    // filtres
    const counts = { tous: c.acces.length }; for (const s in STATUT) counts[s] = c.acces.filter(a => a.statut === s).length;
    $('filters').innerHTML = ['tous', 'confirme', 'probable', 'averifier'].map(k => `<button data-f="${k}" class="${filter === k ? 'on' : ''}">${k === 'tous' ? 'Tous' : STATUT[k]} (${counts[k]})</button>`).join('');
    for (const b of $('filters').querySelectorAll('button')) b.onclick = () => { filter = b.dataset.f; render(true); };
    // liste triée par PK
    const list = c.acces.filter(a => filter === 'tous' || a.statut === filter).slice().sort((x, y) => (isFinite(x.pk) ? x.pk : 1e9) - (isFinite(y.pk) ? y.pk : 1e9) || (x.dDep || 0) - (y.dDep || 0));
    const rev = c.mode !== 'carte' && c.pkd > c.pkf; if (rev) list.reverse();
    $('accesList').innerHTML = list.length ? list.map(a => `<div class="card ${a.statut}" data-k="${esc(a.key)}">
      <div class="t"><span>${esc(a.nom)}</span><span class="pk">${isFinite(a.pk) ? (a.pkOfficiel !== undefined && isFinite(a.pkOfficiel) ? 'PK ' : 'PK ≈ ') + Data.fmtPK(a.pk) : ''}</span></div>
      <div class="s"><span class="badge ${a.statut}">${STATUT[a.statut]}</span>${a.sources.map(s => `<span class="badge src">${esc(s)}</span>`).join('')} ${esc(a.type)}${a.detail ? ' · ' + esc(a.detail) : ''}</div>
      ${a.commentaire ? `<div class="s">💬 ${esc(a.commentaire)}</div>` : ''}</div>`).join('')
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
    $('btnSearch').textContent = '↻ Relancer (recherche en cours…)'; msg.className = 'msg';
    if (auto) msg.textContent = 'Reprise de la recherche…';
    try {
      let res;
      const step = t => { if (wanted()) { msg.textContent = t; lastProgress = Date.now(); } };
      if (c.mode === 'carte') { step('Recherche des accès dans OpenStreetMap…'); res = await Data.searchByBox(c.p1, c.p2, c.rayon); }
      else res = await Data.searchByPK(c, step, wanted);
      if (!wanted()) return; // une recherche plus récente a pris le relais
      // fusion : on garde le travail de l'utilisateur
      const ref = await DB.all('referentiel');
      const merged = c.acces.filter(a => a.statut !== 'probable' || a.modifie || a.sources.includes('Manuel'));
      const has = a => merged.find(m => m.key === a.key || Data.dist([m.lat, m.lon], [a.lat, a.lon]) < 20);
      let added = 0;
      for (const a of res.acces) { const m = has(a); if (m) { m.sources = [...new Set([...m.sources, ...a.sources])]; if (!isFinite(m.pk)) m.pk = a.pk; } else { merged.push(a); added++; } }
      // accès confirmés du référentiel situés dans la zone
      for (const r of ref) {
        const near = Data.nearestOnLines([r.lat, r.lon], res.lines.length ? res.lines : [[[r.lat, r.lon, NaN]]]);
        if (!res.lines.length || near.d > (c.rayon || 300)) continue;
        const m = has(r);
        if (m) { if (m.statut !== 'confirme') { m.statut = 'confirme'; m.commentaire = m.commentaire || r.commentaire; } }
        else merged.push({ ...r, pk: near.pk, sources: [...new Set([...(r.sources || []), 'Référentiel'])] });
      }
      c.acces = merged; c.lines = res.lines; c.contexte = res.contexte || []; c.nomLigne = res.nomLigne || c.nomLigne; c.majRecherche = Date.now();
      await save(); render();
      msg.textContent = `${res.acces.length} accès trouvés (${added} nouveaux). Ce sont des accès probables, à vérifier.` + (res.pnCount === 0 && c.mode !== 'carte' ? '\n(Aucun passage à niveau SNCF trouvé pour cette ligne : PK estimés d\'après le tracé.)' : '');
    } catch (e) {
      if (e.cancelled || !wanted()) return;
      msg.className = 'msg err';
      msg.textContent = 'Recherche impossible : ' + e.message + (c.mode !== 'carte' ? '\nTu peux aussi créer le chantier en définissant la zone sur la carte (bouton « Zone sur la carte »).' : '');
      if (c.mode !== 'carte' && !$('btnZone')) {
        const b = document.createElement('button'); b.id = 'btnZone'; b.className = 'btn'; b.textContent = 'Zone sur la carte';
        b.onclick = startZonePick; $('chMsg').after(b);
      }
    } finally { if (my === searchId) { searching = false; $('btnSearch').textContent = '↻ Relancer la recherche'; } }
  }
  $('btnSearch').onclick = () => runSearch();
  // Retour dans l'appli : si la recherche était figée (Android met l'appli en pause), on la reprend
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && searching && current && Date.now() - lastProgress > 15000) runSearch(true);
  });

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
  let dlgKey = null, dlgStatut = null, miniMap = null, miniMk = null;
  function openAcces(key) {
    const a = current.acces.find(x => x.key === key); if (!a) return;
    dlgKey = key; dlgStatut = a.statut;
    $('dTitle').textContent = a.nom;
    $('dMeta').textContent = [a.type, isFinite(a.pk) ? 'PK ' + (isFinite(a.pkOfficiel) ? '' : '≈ ') + Data.fmtPK(a.pk) : '', 'Source : ' + a.sources.join(', '), a.detail, a.lat.toFixed(6) + ', ' + a.lon.toFixed(6)].filter(Boolean).join(' · ');
    const l = Data.links(a.lat.toFixed(6), a.lon.toFixed(6));
    $('lView').href = l.view; $('lGo').href = l.go; $('lWaze').href = l.waze; $('lImaj').href = l.imajnet;
    $('dNom').value = a.nom; $('dCom').value = a.commentaire || '';
    paintSeg(); $('dlg').returnValue = ''; $('dlg').showModal();
    if (!miniMap) { miniMap = L.map('dMap', { zoomControl: false, attributionControl: true }); satLayer().addTo(miniMap); miniMk = L.circleMarker([0, 0], { radius: 9, color: '#fff', weight: 3, fillColor: '#e11d48', fillOpacity: 1 }).addTo(miniMap); }
    miniMap.invalidateSize(); miniMap.setView([a.lat, a.lon], 18); miniMk.setLatLng([a.lat, a.lon]);
    setTimeout(() => miniMap.invalidateSize(), 100);
  }
  function paintSeg() { for (const b of $('dStatut').querySelectorAll('button')) b.classList.toggle('on', b.dataset.s === dlgStatut); }
  for (const b of $('dStatut').querySelectorAll('button')) b.onclick = () => { dlgStatut = b.dataset.s; paintSeg(); };
  $('dlg').addEventListener('close', async () => {
    if ($('dlg').returnValue !== 'save') return;
    const a = current.acces.find(x => x.key === dlgKey); if (!a) return;
    a.nom = $('dNom').value.trim() || a.nom; a.commentaire = $('dCom').value.trim();
    const was = a.statut; a.statut = dlgStatut; a.modifie = true; a.majLe = Date.now();
    if (a.statut === 'confirme') await DB.put('referentiel', { key: a.key, lat: a.lat, lon: a.lon, nom: a.nom, type: a.type, commentaire: a.commentaire, pk: a.pk, sources: a.sources, statut: 'confirme', ligne: current.ligne, confirmeLe: Date.now() });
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
    const rows = [['Nom', 'Type', 'PK', 'Statut', 'Sources', 'Commentaire', 'Latitude', 'Longitude', 'Google Maps', 'Itinéraire Maps', 'Waze', 'Imajnet']];
    for (const a of c.acces.slice().sort((x, y) => (x.pk || 0) - (y.pk || 0))) {
      const l = Data.links(a.lat.toFixed(6), a.lon.toFixed(6));
      rows.push([a.nom, a.type, isFinite(a.pk) ? Data.fmtPK(a.pk) : '', STATUT[a.statut], a.sources.join(', '), a.commentaire || '', a.lat.toFixed(6).replace('.', ','), a.lon.toFixed(6).replace('.', ','), l.view, l.go, l.waze, l.imajnet]);
    }
    download(c.nom.replace(/[^\w\- ]+/g, '_') + '.csv', '﻿' + rows.map(r => r.map(q).join(sep)).join('\r\n'), 'text/csv;charset=utf-8');
  };
  $('btnDelCh').onclick = async () => {
    if ($('btnDelCh').dataset.armed !== '1') { $('btnDelCh').dataset.armed = '1'; $('btnDelCh').textContent = 'Appuie encore pour confirmer'; setTimeout(() => { $('btnDelCh').dataset.armed = ''; $('btnDelCh').textContent = 'Supprimer le chantier'; }, 4000); return; }
    $('btnDelCh').dataset.armed = ''; $('btnDelCh').textContent = 'Supprimer le chantier';
    await DB.del('chantiers', current.id); toast('Chantier supprimé'); home();
  };
  $('btnBackup').onclick = async () => {
    const data = { app: 'acces-chantier', version: 1, date: new Date().toISOString(), chantiers: await DB.all('chantiers'), referentiel: await DB.all('referentiel') };
    download('sauvegarde-acces-chantier-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify(data), 'application/json');
  };
  $('fileRestore').onchange = async e => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const d = JSON.parse(await file.text());
      if (d.app !== 'acces-chantier') throw new Error('fichier non reconnu');
      for (const c of d.chantiers || []) await DB.put('chantiers', c);
      for (const r of d.referentiel || []) await DB.put('referentiel', r);
      toast(`Restauré : ${(d.chantiers || []).length} chantier(s), ${(d.referentiel || []).length} accès confirmé(s).`, 5000); home();
    } catch (err) { toast('Restauration impossible : ' + err.message, 5000); }
    e.target.value = '';
  };

  /* ---------- Réseau & hors connexion ---------- */
  const net = () => { $('net').classList.toggle('off', !navigator.onLine); $('net').title = navigator.onLine ? 'Connecté' : 'Hors connexion'; };
  addEventListener('online', net); addEventListener('offline', net); net();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  home();
}
