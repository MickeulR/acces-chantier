/* Lecteur PDF intégré : lecture (PDF.js), annotations (calque maison), enregistrement (pdf-lib). */
'use strict';
window.PdfViewer = (() => {
  let API = null; // fourni par app.js : DB, toast, uid, esc, fmtDate, chantier(), openAcces(key)
  const $ = id => document.getElementById(id);
  let pdfjs = null;
  const loadPdfjs = async () => {
    if (pdfjs) return pdfjs;
    pdfjs = await import('./vendor/pdfjs/pdf.min.js');
    pdfjs.GlobalWorkerOptions.workerSrc = 'vendor/pdfjs/pdf.worker.min.js';
    return pdfjs;
  };
  const loadPdfLib = () => window.PDFLib ? Promise.resolve(window.PDFLib) : new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'vendor/pdf-lib.min.js'; s.onload = () => res(window.PDFLib); s.onerror = () => rej(new Error('outil PDF non chargé')); document.head.appendChild(s); });

  /* ---------- Outils et réglages ---------- */
  const ERASER = '<svg class="pv-ico" viewBox="0 0 24 24" width="22" height="22"><g transform="rotate(-40 12 12)"><rect x="2.5" y="7.5" width="7" height="9" rx="1.5" fill="#f472b6" stroke="#1f2937" stroke-width="1.3"/><rect x="9.5" y="7.5" width="12" height="9" rx="1.5" fill="#60a5fa" stroke="#1f2937" stroke-width="1.3"/></g><path d="M4 21.5h16" stroke="#94a3b8" stroke-width="1.4" stroke-linecap="round"/></svg>';
  const TOOLS = {
    ink: { nom: 'Pinceau', ico: '✏️', kind: 'stroke', def: { color: '#dc2626', width: 2, opacity: 1 } },
    hl: { nom: 'Surligneur', ico: '🖍️', kind: 'stroke', def: { color: '#facc15', width: 12, opacity: 0.4 } },
    cross: { nom: 'Croix', ico: '✕', kind: 'size', def: { color: '#dc2626', width: 2.5, opacity: 1, size: 10 } },
    check: { nom: 'Coche', ico: '✓', kind: 'size', def: { color: '#16a34a', width: 2.5, opacity: 1, size: 10 } },
    line: { nom: 'Ligne', ico: '╱', kind: 'stroke', def: { color: '#2563eb', width: 2, opacity: 1 } },
    arrow: { nom: 'Flèche', ico: '➚', kind: 'stroke', def: { color: '#2563eb', width: 2, opacity: 1 } },
    rect: { nom: 'Rectangle', ico: '▭', kind: 'stroke', def: { color: '#dc2626', width: 2, opacity: 1 } },
    ellipse: { nom: 'Cercle', ico: '◯', kind: 'stroke', def: { color: '#dc2626', width: 2, opacity: 1 } },
    cloud: { nom: 'Nuage', ico: '☁️', kind: 'stroke', def: { color: '#dc2626', width: 1.5, opacity: 1 } },
    text: { nom: 'Texte', ico: 'T', kind: 'size', def: { color: '#dc2626', width: 1, opacity: 1, size: 18, font: 'helv' } },
    note: { nom: 'Note', ico: '💬', kind: 'color', def: { color: '#f59e0b', width: 1, opacity: 1 } },
    photo: { nom: 'Photo', ico: '📷', kind: 'none', def: { color: '#000000', width: 1, opacity: 1 } },
    acces: { nom: 'Accès', ico: '📍', kind: 'none', def: { color: '#2563eb', width: 1, opacity: 1 } },
    eraser: { nom: 'Gomme', ico: ERASER, kind: 'eraser', def: { color: '#000000', width: 8, opacity: 1 } }
  };
  const FONTS = {
    helv: { nom: 'Helvetica', css: 'Helvetica, Arial, sans-serif', b: 400, std: 'Helvetica', k: 0.55 },
    helvB: { nom: 'Helvetica gras', css: 'Helvetica, Arial, sans-serif', b: 700, std: 'HelveticaBold', k: 0.6 },
    times: { nom: 'Times', css: '"Times New Roman", Times, serif', b: 400, std: 'TimesRoman', k: 0.5 },
    timesB: { nom: 'Times gras', css: '"Times New Roman", Times, serif', b: 700, std: 'TimesRomanBold', k: 0.53 },
    cour: { nom: 'Courier', css: '"Courier New", Courier, monospace', b: 400, std: 'Courier', k: 0.6 },
    courB: { nom: 'Courier gras', css: '"Courier New", Courier, monospace', b: 700, std: 'CourierBold', k: 0.6 }
  };
  const FT = a => FONTS[a.font] || FONTS.helv;
  const PIN = 30; // hauteur de l'épingle d'accès (points PDF)
  const NOTE = 26; // taille de l'icône de note (points PDF)
  const QUICK = ['#dc2626', '#2563eb', '#16a34a', '#111111', '#f97316', '#facc15', '#9333ea', '#ffffff'];
  let reglages = {};
  try { reglages = JSON.parse(localStorage.getItem('pdfReglages') || '{}'); } catch (e) { reglages = {}; }
  let recents = [];
  try { recents = JSON.parse(localStorage.getItem('pdfRecents') || '[]'); } catch (e) { recents = []; }
  const R = t => ({ ...TOOLS[t].def, ...(reglages[t] || {}) });
  const saveReglages = () => { try { localStorage.setItem('pdfReglages', JSON.stringify(reglages)); localStorage.setItem('pdfRecents', JSON.stringify(recents)); } catch (e) { } };
  function noteRecent(t) {
    const r = R(t), k = { color: r.color, width: r.width, opacity: r.opacity };
    recents = [k, ...recents.filter(x => !(x.color === k.color && x.width === k.width && x.opacity === k.opacity))].slice(0, 3); saveReglages();
  }

  /* ---------- État ---------- */
  let doc = null, rec = null, pages = [], annots = [], images = {}, userRot = {}, tool = null, selId = null;
  let z = 1, tx = 0, ty = 0, baseW = 0, hide = false, night = false, dirty = false, savedJSON = '[]';
  let undoS = [], redoS = [], draftTimer = null, renderTimer = null, searchHits = [], searchIdx = -1;
  const GAP = 10; let lastW = 0;
  const snapshot = () => JSON.stringify({ annots, userRot }, (k, v) => k === '_edit' ? undefined : v);
  function pushUndo() { undoS.push(snapshot()); redoS = []; }
  function changed() { const d0 = dirty; dirty = snapshot() !== savedJSON; paintBar(); if (d0 !== dirty) paintTabs(); clearTimeout(draftTimer); draftTimer = setTimeout(saveDraft, 800); }
  async function saveDraft() {
    if (!rec) return;
    const all = await API.DB.all('docs'), r = all.find(d => d.id === rec.id); if (!r) return;
    r.brouillon = dirty ? { annots, userRot, images: usedImages() } : null; await API.DB.put('docs', r);
  }
  const usedImages = () => { const o = {}; for (const a of annots) if (a.img && images[a.img]) o[a.img] = images[a.img]; return o; };

  /* ---------- Onglets : plusieurs PDF ouverts en même temps ---------- */
  const MAXTABS = 5;
  let tabs = [], cur = -1; // tabs[cur] est l'onglet affiché ; son état vit dans les variables ci-dessus
  const stash = () => ({ doc, rec, pages, annots, images, userRot, z, tx, ty, baseW, dirty, savedJSON, undoS, redoS, avantFit, box: $('pvPages') });
  function unstash(t) { ({ doc, rec, pages, annots, images, userRot, z, tx, ty, baseW, dirty, savedJSON, undoS, redoS, avantFit } = t); }
  async function flushDraft() { if (draftTimer) { clearTimeout(draftTimer); draftTimer = null; await saveDraft(); } }
  function resetUi() { tool = null; selId = null; searchHits = []; searchIdx = -1; draft = null; closePanels(); $('pvView').classList.remove('drawing'); $('pvQn').textContent = ''; }
  function swapBox(box) { const old = $('pvPages'); if (old === box) return; old.removeAttribute('id'); box.id = 'pvPages'; old.replaceWith(box); }
  async function leave() { if (cur < 0) return; await flushDraft(); tabs[cur] = stash(); }
  async function switchTo(i) {
    if (ed) commitText();
    if (i === cur && $('dlgPdf').open) return;
    await leave(); cur = i; unstash(tabs[i]); swapBox(tabs[i].box); resetUi();
    for (const p of pages) for (const h of [p.hits]) h.innerHTML = '';
    $('pvTitle').textContent = rec.nom;
    show();
    if (Math.abs($('pvView').clientWidth - lastW) > 1) { const c = curPage(); layout(); gotoPage(c, true); } else { clamp(); apply(); scheduleRender(0); }
    paintBar(); paintTabs();
  }
  function show() { if (!$('dlgPdf').open) { $('dlgPdf').showModal(); document.body.classList.add('pv-open'); } }
  // retour à l'appli : les PDF restent ouverts (bouton 📄 pour revenir)
  async function hideViewer() {
    if (ed) commitText();
    if (cur >= 0) { await flushDraft(); saveVue(); tabs[cur] = stash(); }
    fullscreen(false); closePanels(); $('dlgPdf').close(); document.body.classList.remove('pv-open'); paintDock(); API.onDocs && API.onDocs();
  }
  async function saveVue() { try { const all = await API.DB.all('docs'), r = all.find(x => x.id === rec.id); if (r) { r.vue = { page: curPage(), zoom: Math.round(z * 100) / 100 }; await API.DB.put('docs', r); } } catch (e) { } }
  // en paysage, les onglets prennent place dans la barre du titre
  function placeTabs() {
    const T = $('pvTabs'), top = document.querySelector('.pv-top'), land = innerWidth > innerHeight && innerHeight < 600;
    if (land && T.parentElement !== top) top.insertBefore(T, $('pvFitBtn'));
    else if (!land && T.parentElement === top) top.after(T);
    $('dlgPdf').classList.toggle('pv-land', land);
  }
  function paintTabs() {
    placeTabs();
    const T = $('pvTabs');
    T.innerHTML = tabs.map((t, i) => { const r = i === cur ? rec : t.rec, d = i === cur ? dirty : t.dirty; return `<span class="pv-tab${i === cur ? ' on' : ''}" data-i="${i}"><b>${d ? '● ' : ''}${API.esc(r.nom.replace(/\.pdf$/i, ''))}</b>${i === cur ? `<small class="pv-tpg">${API.esc($('pvPageNo').textContent)}</small>` : ''}<button type="button" data-x="${i}" title="Fermer ce PDF">✕</button></span>`; }).join('') +
      `<button type="button" class="pv-tadd" data-add="1" title="Ouvrir un autre PDF du chantier">＋</button>`;
    // nom complet sur 2 lignes au plus : la police rétrécit si besoin
    for (const b of T.querySelectorAll('.pv-tab b')) { let fs = 13; b.style.fontSize = fs + 'px'; while (b.scrollHeight > Math.ceil(fs * 1.2 * 2) + 1 && fs > 8) { fs -= 0.5; b.style.fontSize = fs + 'px'; } }
    const on = T.querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function paintDock() {
    const D = $('pvDock'); if (!D) return; D.hidden = !tabs.length;
    D.innerHTML = `📄<b>${tabs.length}</b><small>PDF ouvert${tabs.length > 1 ? 's' : ''}</small>`;
  }
  async function closeTab(i) {
    if (ed) commitText();
    if (i !== cur) await switchTo(i);
    if (dirty) {
      const v = await new Promise(res => { const d = $('pvQuitDlg'); d.showModal(); d.onclick = e => { const b = e.target.closest('button'); if (b) { d.close(); res(b.dataset.v); } }; });
      if (v === 'stay') return;
      if (v === 'save' && !(await save())) return;
      if (v === 'quit') { dirty = false; clearTimeout(draftTimer); draftTimer = null; const all = await API.DB.all('docs'), r = all.find(x => x.id === rec.id); if (r) { r.brouillon = null; await API.DB.put('docs', r); } }
    }
    await flushDraft(); await saveVue();
    if (doc) doc.destroy();
    tabs.splice(cur, 1); cur = -1; doc = null; pages = [];
    if (tabs.length) { await switchTo(Math.min(i, tabs.length - 1)); }
    else { const b = document.createElement('div'); b.className = 'pv-pages'; swapBox(b); fullscreen(false); closePanels(); $('dlgPdf').close(); document.body.classList.remove('pv-open'); API.onDocs && API.onDocs(); }
    paintDock();
  }
  async function pickDoc() {
    const c = API.chantier(), P = $('pvDocs'); closePanels(); P.hidden = false;
    const open = new Set(tabs.map((t, i) => (i === cur ? rec : t.rec).id));
    const list = (await API.DB.all('docs')).filter(d => c && d.ch === c.id).sort((a, b) => (a.ordre ?? a.ajout) - (b.ordre ?? b.ajout));
    P.innerHTML = `<div class="pv-ph"><b>Ouvrir un PDF du chantier</b></div>` + (list.length ? list.map(d => `<button type="button" data-id="${d.id}">${open.has(d.id) ? '✓ ' : '📄 '}${API.esc(d.nom)}</button>`).join('') : '<p class="pv-empty">Aucun PDF dans ce chantier.</p>');
    P.onclick = e => { const b = e.target.closest('[data-id]'); if (!b) return; P.hidden = true; open_(b.dataset.id); };
  }

  /* ---------- Ouverture ---------- */
  async function open(docId, opts = {}) { return open_(docId, opts); }
  async function open_(docId, opts = {}) {
    if (ed) commitText();
    // déjà ouvert : on bascule sur son onglet
    const k = tabs.findIndex((t, i) => (i === cur ? rec : t.rec).id === docId);
    if (k >= 0) {
      await switchTo(k);
      if (opts.pt && pages[opts.page]) { z = 2.5; centerOn(pages[opts.page], opts.pt, 0.5); } else if (opts.page != null) gotoPage(opts.page, true);
      return;
    }
    const all = await API.DB.all('docs'), r0 = all.find(d => d.id === docId); if (!r0) return API.toast('PDF introuvable');
    if (tabs.length >= MAXTABS) {
      const j = tabs.findIndex((t, i) => i !== cur && !t.dirty);
      if (j < 0) return API.toast(`${MAXTABS} PDF déjà ouverts : ferme-en un (✕ sur son onglet).`, 4000);
      await leave(); const t = tabs[j]; if (t.doc) t.doc.destroy(); tabs.splice(j, 1); if (j < cur) cur--; unstash(tabs[cur]);
    }
    await leave();
    rec = r0; doc = null; pages = []; annots = []; images = {}; userRot = {}; avantFit = null; dirty = false;
    const box = document.createElement('div'); box.className = 'pv-pages'; swapBox(box);
    tabs.push(null); cur = tabs.length - 1; tabs[cur] = stash();
    show(); paintTabs(); paintDock();
    $('pvTitle').textContent = rec.nom; $('pvPages').innerHTML = '<div class="pv-wait">Ouverture du PDF…</div>';
    resetUi(); hide = false; undoS = []; redoS = []; z = 1; tx = ty = 0;
    try {
      const lib = await loadPdfjs();
      const data = new Uint8Array(await (rec.src || rec.blob).arrayBuffer());
      doc = await lib.getDocument({ data, standardFontDataUrl: 'vendor/pdfjs/standard_fonts/', cMapUrl: 'vendor/pdfjs/cmaps/', cMapPacked: true, isEvalSupported: false }).promise;
    } catch (e) { $('pvPages').innerHTML = '<div class="pv-wait">PDF illisible : ' + API.esc(e.message) + '</div>'; return; }
    annots = JSON.parse(JSON.stringify(rec.annots || [])); images = { ...(rec.images || {}) }; userRot = { ...(rec.rot || {}) };
    savedJSON = snapshot();
    if (rec.brouillon && rec.brouillon.annots) { annots = rec.brouillon.annots; userRot = rec.brouillon.userRot || {}; Object.assign(images, rec.brouillon.images || {}); API.toast('Modifications non enregistrées retrouvées.', 4000); }
    dirty = snapshot() !== savedJSON;
    const ps = [];
    for (let i = 1; i <= doc.numPages; i++) ps.push({ n: i - 1, page: await doc.getPage(i) });
    pages = ps;
    layout(true);
    const v = opts.page != null ? { page: opts.page, zoom: 1 } : (rec.vue || { page: 0, zoom: 1 });
    z = Math.max(1, Math.min(6, v.zoom || 1)); gotoPage(Math.min(pages.length - 1, v.page || 0), true);
    if (opts.pt && pages[opts.page]) { z = 2.5; centerOn(pages[opts.page], opts.pt, 0.5); }
    tabs[cur] = stash(); paintBar(); paintTabs();
  }

  /* ---------- Mise en page ---------- */
  function rotOf(p) { return ((p.page.rotate || 0) + (userRot[p.n] || 0)) % 360; }
  function layout(rebuild) {
    const view = $('pvView'); lastW = view.clientWidth; baseW = Math.max(200, view.clientWidth - 16);
    let top = 8;
    const box = $('pvPages');
    if (rebuild) box.innerHTML = '';
    for (const p of pages) {
      const vp1 = p.page.getViewport({ scale: 1, rotation: rotOf(p) });
      p.scale = baseW / vp1.width; p.vp = p.page.getViewport({ scale: p.scale, rotation: rotOf(p) });
      p.w = p.vp.width; p.h = p.vp.height; p.top = top; p.left = 8; top += p.h + GAP;
      if (rebuild || !p.el) {
        p.el = document.createElement('div'); p.el.className = 'pv-page';
        p.el.innerHTML = `<canvas class="pv-base"></canvas><svg class="pv-svg" xmlns="http://www.w3.org/2000/svg"></svg><svg class="pv-hits" xmlns="http://www.w3.org/2000/svg"></svg><span class="pv-num">${p.n + 1}</span>`;
        box.appendChild(p.el); p.cv = p.el.querySelector('canvas'); p.det = null; p.svg = p.el.querySelector('.pv-svg'); p.hits = p.el.querySelector('.pv-hits'); p.rendered = 0;
      }
      Object.assign(p.el.style, { top: p.top + 'px', left: p.left + 'px', width: p.w + 'px', height: p.h + 'px' });
      for (const s of [p.svg, p.hits]) { s.setAttribute('width', p.w); s.setAttribute('height', p.h); s.setAttribute('viewBox', `0 0 ${p.w} ${p.h}`); }
      p.rendered = 0; if (p.det) { p.det.remove(); p.det = null; } p.detR = null; drawAnnots(p);
    }
    box.style.height = top + 'px'; box.style.width = (baseW + 16) + 'px';
    clamp(); apply(); scheduleRender(0);
  }
  const contentH = () => pages.length ? pages[pages.length - 1].top + pages[pages.length - 1].h + 8 : 0;
  function clamp() {
    const v = $('pvView'), W = (baseW + 16) * z, H = contentH() * z;
    tx = W <= v.clientWidth ? (v.clientWidth - W) / 2 : Math.min(0, Math.max(v.clientWidth - W, tx));
    ty = H <= v.clientHeight ? Math.max(0, Math.min(ty, 0)) : Math.min(0, Math.max(v.clientHeight - H, ty));
  }
  let numRaf = 0;
  function apply() {
    $('pvPages').style.transform = `translate(${tx}px,${ty}px) scale(${z})`;
    if (!numRaf) numRaf = requestAnimationFrame(() => { numRaf = 0; const c = curPage(), t = pages.length ? `${c + 1} / ${pages.length}` : ''; if ($('pvPageNo').textContent !== t) $('pvPageNo').textContent = t; const g = document.querySelector('#pvTabs .pv-tab.on .pv-tpg'); if (g && g.textContent !== t) g.textContent = t; });
  }
  function curPage() {
    const mid = (-ty + $('pvView').clientHeight * 0.3) / z;
    let best = 0; for (const p of pages) if (p.top <= mid) best = p.n; return best;
  }
  function gotoPage(n, instant) {
    const p = pages[n]; if (!p) return;
    ty = -(p.top - 4) * z; tx = 0; clamp(); apply(); scheduleRender(instant ? 0 : 60);
  }
  // centre un point PDF de la page à la hauteur fy (0 = haut, 1 = bas) de la zone visible
  function centerOn(p, pt, fy) {
    const A = toV(p, pt), v = $('pvView');
    tx = -(p.left + A[0]) * z + v.clientWidth / 2; ty = -(p.top + A[1]) * z + v.clientHeight * fy; clamp(); apply(); scheduleRender(60);
  }
  // zoom étendu : vue d'ensemble de la page entière ; un 2e appui ramène à la vue d'avant
  let avantFit = null;
  function fitPage() {
    if (avantFit) { ({ z, tx, ty } = avantFit); avantFit = null; clamp(); apply(); scheduleRender(60); paintFit(); return; }
    const p = pages[curPage()]; if (!p) return; const v = $('pvView');
    avantFit = { z, tx, ty };
    z = Math.min(1, (v.clientHeight - 12) / (p.h + 12), (v.clientWidth - 8) / (p.w + 16)); ty = -(p.top - 6) * z; tx = 0; clamp(); apply(); scheduleRender(60); paintFit();
  }
  const paintFit = () => $('pvFitBtn').classList.toggle('open', !!avantFit);
  function scheduleRender(ms) { clearTimeout(renderTimer); renderTimer = setTimeout(renderVisible, ms); }
  let rendering = false, renderGen = 0;
  // rendu : fond de page à résolution fixe (aucun re-rendu pendant le zoom) + zone visible en haute définition,
  // un peu plus large que l'écran pour que les petits déplacements restent nets ; tout rendu est annulé dès qu'un doigt touche l'écran
  let task = null;
  function stopRender() { if (task) { try { task.cancel(); } catch (e) { } task = null; } }
  async function draw(p, cv, vp, transform) { task = p.page.render({ canvasContext: cv.getContext('2d'), viewport: vp, transform }); try { await task.promise; } finally { task = null; } }
  async function renderVisible() {
    if (rendering) { scheduleRender(80); return; }
    if (ptrs.size || inertia) { scheduleRender(120); return; }
    rendering = true;
    const gen = ++renderGen;
    try {
      const v = $('pvView'), vh = v.clientHeight / z, vw = v.clientWidth / z, top = -ty / z, bot = top + vh, left = -tx / z, right = left + vw, dpr = Math.min(window.devicePixelRatio || 1, 3);
      const base = Math.min(1.5 * dpr, 3000 / Math.max(1, baseW));
      const mid = (top + bot) / 2, near = p => Math.max(0, p.top - bot, top - (p.top + p.h));
      const order = pages.slice().sort((a, b) => Math.abs(a.top + a.h / 2 - mid) - Math.abs(b.top + b.h / 2 - mid));
      // libère les pages lointaines
      for (const p of pages) if (near(p) > Math.max(4000, vh * 4)) { if (p.rendered) { p.cv.width = p.cv.height = 1; p.rendered = 0; } if (p.det) { p.det.remove(); p.det = null; p.detR = null; } }
      // 1. fond des pages à l'écran, 2. zone nette, 3. fond des pages voisines
      const k = z * dpr;
      for (const pass of [0, 1, 2]) for (const p of order) {
        if (gen !== renderGen) return;
        const d = near(p), onScreen = d === 0;
        if (pass === 0 && !onScreen) continue;
        if (pass === 2 && (onScreen || d > Math.max(1500, vh * 1.5))) continue;
        if (pass !== 1) {
          if (p.rendered && Math.abs(p.rendered - base) / base < 0.05) continue;
          const vp = p.page.getViewport({ scale: p.scale * base, rotation: rotOf(p) });
          const cv = document.createElement('canvas'); cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height);
          await draw(p, cv, vp);
          cv.className = 'pv-base'; p.cv.replaceWith(cv); p.cv = cv; p.rendered = base; continue;
        }
        if (!onScreen) continue;
        if (k <= base * 1.1) { if (p.det) { p.det.remove(); p.det = null; p.detR = null; } continue; }
        const mx = vw * 0.25, my = vh * 0.25;
        const vx = Math.max(0, left - p.left), vy = Math.max(0, top - p.top), vx2 = Math.min(p.w, right - p.left), vy2 = Math.min(p.h, bot - p.top);
        if (vx2 <= vx || vy2 <= vy) continue;
        const o = p.detR; if (o && Math.abs(o.k - k) / k < 0.02 && o.x <= vx && o.y <= vy && o.x2 >= vx2 && o.y2 >= vy2) continue; // zone déjà nette
        const rx = Math.max(0, vx - mx), ry = Math.max(0, vy - my), rx2 = Math.min(p.w, vx2 + mx), ry2 = Math.min(p.h, vy2 + my);
        const vp = p.page.getViewport({ scale: p.scale * k, rotation: rotOf(p) });
        const cv = document.createElement('canvas'); cv.width = Math.ceil((rx2 - rx) * k); cv.height = Math.ceil((ry2 - ry) * k);
        await draw(p, cv, vp, [1, 0, 0, 1, -rx * k, -ry * k]);
        cv.className = 'pv-det'; Object.assign(cv.style, { left: rx + 'px', top: ry + 'px', width: (rx2 - rx) + 'px', height: (ry2 - ry) + 'px' });
        if (p.det) p.det.replaceWith(cv); else p.cv.after(cv); p.det = cv; p.detR = { k, x: rx, y: ry, x2: rx2, y2: ry2 };
      }
    } catch (e) { if (gen === renderGen) scheduleRender(150); } finally { rendering = false; }
  }

  /* ---------- Coordonnées ---------- */
  function toContent(cx, cy) { const r = $('pvView').getBoundingClientRect(); return [(cx - r.left - tx) / z, (cy - r.top - ty) / z]; }
  function pageAt(x, y) { for (const p of pages) if (y >= p.top && y <= p.top + p.h && x >= p.left - 20 && x <= p.left + p.w + 20) return p; return null; }
  function toPdf(p, x, y) { const q = p.vp.convertToPdfPoint(x - p.left, y - p.top); return [q[0], q[1]]; }
  const toV = (p, q) => p.vp.convertToViewportPoint(q[0], q[1]);

  /* ---------- Dessin des annotations (SVG) ---------- */
  const SVGNS = 'http://www.w3.org/2000/svg';
  const hexA = c => c;
  function cloudPts(a, b, bump) {
    const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
    const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]], out = [];
    for (let i = 0; i < 4; i++) {
      const [ax, ay] = corners[i], [bx, by] = corners[i + 1], L = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.round(L / (bump * 2)));
      const ux = (bx - ax) / L, uy = (by - ay) / L, nx = uy, ny = -ux; // normale extérieure (sens anti-horaire)
      for (let k = 0; k < n; k++) {
        const sx = ax + (bx - ax) * k / n, sy = ay + (by - ay) * k / n, ex = ax + (bx - ax) * (k + 1) / n, ey = ay + (by - ay) * (k + 1) / n;
        const cx = (sx + ex) / 2, cy = (sy + ey) / 2, r = Math.hypot(ex - sx, ey - sy) / 2;
        for (let s = 0; s <= 8; s++) { const t = Math.PI - Math.PI * s / 8; out.push([cx + r * (Math.cos(t) * ux) + r * Math.sin(t) * nx, cy + r * (Math.cos(t) * uy) + r * Math.sin(t) * ny]); }
      }
    }
    return out;
  }
  // nuage à main levée : festons le long du tracé refermé
  function cloudPoly(pts, bump) {
    const P = pts.concat([pts[0]]);
    let area = 0; for (let i = 0; i < P.length - 1; i++) area += P[i][0] * P[i + 1][1] - P[i + 1][0] * P[i][1];
    const sg = area >= 0 ? 1 : -1, step = bump * 2, samp = [P[0]];
    let acc = 0;
    for (let i = 1; i < P.length; i++) {
      let [ax, ay] = P[i - 1]; const [bx, by] = P[i]; let L = Math.hypot(bx - ax, by - ay);
      while (acc + L >= step) { const t = (step - acc) / L; ax += (bx - ax) * t; ay += (by - ay) * t; samp.push([ax, ay]); L = Math.hypot(bx - ax, by - ay); acc = 0; }
      acc += L;
    }
    if (acc > step * 0.3 || samp.length < 3) samp.push(P[0]); else samp[samp.length - 1] = P[0];
    const out = [];
    for (let k = 0; k < samp.length - 1; k++) {
      const [sx, sy] = samp[k], [ex, ey] = samp[k + 1], L = Math.hypot(ex - sx, ey - sy); if (!L) continue;
      const ux = (ex - sx) / L, uy = (ey - sy) / L, nx = uy * sg, ny = -ux * sg, cx = (sx + ex) / 2, cy = (sy + ey) / 2, r = L / 2;
      for (let s = 0; s <= 8; s++) { const t = Math.PI - Math.PI * s / 8; out.push([cx + r * Math.cos(t) * ux + r * Math.sin(t) * nx, cy + r * Math.cos(t) * uy + r * Math.sin(t) * ny]); }
    }
    return out;
  }
  // épingle d'accès : pointe sur le point, tête ronde au-dessus (points locaux tournés comme le texte)
  function pinPts(a) {
    const uv = [[0, 0]];
    const t0 = Math.acos(0.36 / 0.66) - Math.PI / 2; // points de tangence depuis la pointe
    for (let s = 0; s <= 16; s++) { const t = t0 + s * (Math.PI - 2 * t0) / 16; uv.push([Math.cos(t) * PIN * 0.36, PIN * 0.66 + Math.sin(t) * PIN * 0.36]); }
    uv.push([0, 0]);
    return rotPts(a, uv.map(([u, v]) => [u, v]));
  }
  const pinLabel = a => ({ type: 'text', x: 0, y: 0, ...(() => { const [q] = rotPts(a, [[PIN * 0.45, PIN * 1.0]]); return { x: q[0], y: q[1] }; })(), text: a.label || 'Accès', size: 12, color: a.color, opacity: 1, rot: a.rot || 0, font: 'helvB' });
  // géométrie d'une annotation en traits (coordonnées PDF), pour l'écran et l'enregistrement
  function strokes(a) {
    const s = a.size || 10;
    switch (a.type) {
      case 'ink': case 'hl': return [a.pts];
      case 'line': return [a.pts];
      case 'arrow': {
        const [p, q] = a.pts, ang = Math.atan2(q[1] - p[1], q[0] - p[0]), h = Math.max(6, a.width * 4);
        return [a.pts, [[q[0] - h * Math.cos(ang - 0.45), q[1] - h * Math.sin(ang - 0.45)], q, [q[0] - h * Math.cos(ang + 0.45), q[1] - h * Math.sin(ang + 0.45)]]];
      }
      case 'cross': return [[[a.x - s, a.y - s], [a.x + s, a.y + s]], [[a.x - s, a.y + s], [a.x + s, a.y - s]]];
      case 'check': return [[[a.x - s, a.y], [a.x - s * 0.3, a.y - s * 0.7], [a.x + s, a.y + s * 0.8]]];
      case 'rect': { const [p, q] = a.pts; return [[[p[0], p[1]], [q[0], p[1]], [q[0], q[1]], [p[0], q[1]], [p[0], p[1]]]]; }
      case 'cloud': return [a.pts.length > 2 ? cloudPoly(a.pts, Math.max(4, a.width * 3)) : cloudPts(a.pts[0], a.pts[1], Math.max(4, a.width * 3))];
      case 'acces': return [pinPts(a)];
      default: return [];
    }
  }
  function bbox(a) {
    let pts;
    if (a.type === 'ellipse' || a.type === 'photo') pts = a.pts;
    else if (a.type === 'text') { const lines = (a.text || '').split('\n'), w = Math.max(...lines.map(l => l.length)) * a.size * FT(a).k, h = lines.length * a.size * 1.2; pts = rotPts(a, [[0, 0], [w, -h]]); }
    else if (a.type === 'acces') { const b = bbox(pinLabel(a)); pts = pinPts(a).concat([[b[0], b[1]], [b[2], b[3]]]); }
    else if (a.type === 'note') pts = [[a.x, a.y], [a.x + NOTE, a.y - NOTE]];
    else pts = strokes(a).flat();
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  // texte : points locaux (u,v) tournés selon la rotation de création, autour de l'ancre
  function rotPts(a, uv) { const t = (a.rot || 0) * Math.PI / 180; return uv.map(([u, v]) => [a.x + u * Math.cos(t) - v * Math.sin(t), a.y + u * Math.sin(t) + v * Math.cos(t)]); }
  function el(tag, attrs, parent) { const e = document.createElementNS(SVGNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; }
  function drawAnnots(p) {
    const g = p.svg; g.innerHTML = ''; if (hide) return;
    for (const a of annots) if (a.page === p.n && !a._edit) drawOne(p, a, g);
    const s = annots.find(a => a.id === selId && a.page === p.n);
    if (s) {
      const [x0, y0, x1, y1] = bbox(s), A = toV(p, [x0, y0]), B = toV(p, [x1, y1]);
      const L = Math.min(A[0], B[0]) - 6, T = Math.min(A[1], B[1]) - 6, W = Math.abs(B[0] - A[0]) + 12, H = Math.abs(B[1] - A[1]) + 12;
      el('rect', { x: L, y: T, width: W, height: H, fill: 'none', stroke: '#2563eb', 'stroke-width': 1.5 / z, 'stroke-dasharray': `${5 / z} ${4 / z}` }, g);
      el('circle', { cx: L + W, cy: T + H, r: 9 / z, fill: '#2563eb', stroke: '#fff', 'stroke-width': 2 / z, class: 'pv-handle' }, g);
    }
  }
  function drawOne(p, a, g) {
    const sc = p.scale, col = a.color, op = a.opacity ?? 1;
    if (a.type === 'ellipse') {
      const A = toV(p, a.pts[0]), B = toV(p, a.pts[1]);
      el('ellipse', { cx: (A[0] + B[0]) / 2, cy: (A[1] + B[1]) / 2, rx: Math.abs(B[0] - A[0]) / 2, ry: Math.abs(B[1] - A[1]) / 2, fill: 'none', stroke: col, 'stroke-width': a.width * sc, 'stroke-opacity': op }, g); return;
    }
    if (a.type === 'text') {
      const P = toV(p, [a.x, a.y]), ang = (rotOf(p) - (a.rot || 0) + 360) % 360;
      const t = el('text', { x: P[0], y: P[1], fill: col, 'fill-opacity': op, 'font-size': a.size * sc, 'font-family': FT(a).css, 'font-weight': FT(a).b, transform: `rotate(${ang} ${P[0]} ${P[1]})` }, g);
      (a.text || '').split('\n').forEach((l, i) => { const s = el('tspan', { x: P[0], dy: i ? a.size * sc * 1.2 : a.size * sc * 0.85 }, t); s.textContent = l || ' '; });
      return;
    }
    if (a.type === 'acces') {
      const d = pinPts(a).map((q, i) => { const v = toV(p, q); return (i ? 'L' : 'M') + v[0].toFixed(1) + ' ' + v[1].toFixed(1); }).join('') + 'Z';
      el('path', { d, fill: col, stroke: '#fff', 'stroke-width': 1.2 * sc }, g);
      const [c] = rotPts(a, [[0, PIN * 0.66]]), C = toV(p, c); el('circle', { cx: C[0], cy: C[1], r: PIN * 0.14 * sc, fill: '#fff' }, g);
      const L = pinLabel(a), [x0, y0, x1, y1] = bbox(L), A = toV(p, [x0, y0]), B = toV(p, [x1, y1]);
      el('rect', { x: Math.min(A[0], B[0]) - 2 * sc, y: Math.min(A[1], B[1]) - 1 * sc, width: Math.abs(B[0] - A[0]) + 4 * sc, height: Math.abs(B[1] - A[1]) + 2 * sc, rx: 2 * sc, fill: '#ffffffd9' }, g);
      drawOne(p, L, g); return;
    }
    if (a.type === 'note') {
      const P = toV(p, [a.x, a.y]), s = NOTE * sc;
      const gg = el('g', { class: 'pv-note', 'data-id': a.id }, g);
      el('rect', { x: P[0], y: P[1], width: s, height: s, rx: 3 * sc, fill: col, stroke: '#00000055', 'stroke-width': 1 }, gg);
      const t = el('text', { x: P[0] + s / 2, y: P[1] + s * 0.72, 'font-size': s * 0.7, 'text-anchor': 'middle', fill: '#fff' }, gg); t.textContent = '✎';
      return;
    }
    if (a.type === 'photo') {
      const A = toV(p, a.pts[0]), B = toV(p, a.pts[1]), x = Math.min(A[0], B[0]), y = Math.min(A[1], B[1]), w = Math.abs(B[0] - A[0]), h = Math.abs(B[1] - A[1]);
      const ang = (rotOf(p) - (a.rot || 0) + 360) % 360;
      el('image', { href: images[a.img] || '', x, y, width: w, height: h, preserveAspectRatio: 'none', transform: ang ? `rotate(${ang} ${x + w / 2} ${y + h / 2})` : '' }, g);
      return;
    }
    for (const s of strokes(a)) {
      const d = s.map((q, i) => { const v = toV(p, q); return (i ? 'L' : 'M') + v[0].toFixed(1) + ' ' + v[1].toFixed(1); }).join('');
      el('path', { d, fill: 'none', stroke: col, 'stroke-width': a.width * sc, 'stroke-opacity': op, 'stroke-linecap': a.type === 'hl' ? 'butt' : 'round', 'stroke-linejoin': 'round' }, g);
    }
  }
  const redraw = n => { for (const p of pages) if (n == null || p.n === n) drawAnnots(p); };

  /* ---------- Gestes ---------- */
  const ptrs = new Map(); let gest = null, lpTimer = null, lastTap = 0, vel = [0, 0], inertia = null;
  function hit(p, q, tol) { // annotation sous le doigt (coordonnées PDF)
    for (let i = annots.length - 1; i >= 0; i--) {
      const a = annots[i]; if (a.page !== p.n) continue;
      const [x0, y0, x1, y1] = bbox(a); if (q[0] >= x0 - tol && q[0] <= x1 + tol && q[1] >= y0 - tol && q[1] <= y1 + tol) {
        if (['ink', 'hl', 'line', 'arrow', 'cross', 'check', 'cloud', 'rect'].includes(a.type) && a.type !== 'rect' && a.type !== 'cloud') { if (!strokes(a).some(s => s.some((pt, k) => k && segD(q, s[k - 1], pt) <= tol + (a.width || 1)))) continue; }
        return a;
      }
    }
    return null;
  }
  function segD(q, a, b) { const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / L)) : 0; return Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dy); }
  function onDown(e) {
    if (e.target.closest('.pv-float')) return;
    if (ed) { commitText(); e.preventDefault(); return; }
    const ouverts = ['pvSearch', 'pvThumbs', 'pvList', 'pvMore', 'pvColors', 'pvDocs'].filter(id => !$(id).hidden);
    if (ouverts.length && !ptrs.size) { for (const id of ouverts) $(id).hidden = true; e.preventDefault(); return; }
    $('pvView').setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    stopInertia(); renderGen++; stopRender();
    if (avantFit && ptrs.size === 1) { avantFit = null; paintFit(); }
    if (ptrs.size === 2) { cancelDraw(); clearTimeout(lpTimer); const [a, b] = [...ptrs.values()]; gest = { type: 'pinch', d: Math.hypot(a[0] - b[0], a[1] - b[1]), z, tx, ty, cx: (a[0] + b[0]) / 2, cy: (a[1] + b[1]) / 2 }; return; }
    if (ptrs.size > 2) return;
    const [cx, cy] = toContent(e.clientX, e.clientY), p = pageAt(cx, cy), q = p ? toPdf(p, cx, cy) : null;
    gest = { type: 'tap', sx: e.clientX, sy: e.clientY, lx: e.clientX, ly: e.clientY, t: performance.now(), p, q, moved: false };
    // sélection en cours : déplacer / agrandir
    const s = annots.find(a => a.id === selId);
    if (s && p && s.page === p.n) {
      const [x0, y0, x1, y1] = bbox(s), A = toV(p, [x0, y0]), B = toV(p, [x1, y1]);
      const hx = Math.max(A[0], B[0]) + 6 + p.left, hy = Math.max(A[1], B[1]) + 6 + p.top;
      if (Math.hypot(cx - hx, cy - hy) < 22 / z) { pushUndo(); gest = { ...gest, type: 'resize', a: s, start: JSON.stringify(s), bb: [x0, y0, x1, y1] }; return; }
      const tol = 8 / (z * p.scale);
      if (q[0] >= x0 - tol && q[0] <= x1 + tol && q[1] >= y0 - tol && q[1] <= y1 + tol) { pushUndo(); gest = { ...gest, type: 'move', a: s, start: JSON.stringify(s) }; return; }
    }
    lpTimer = setTimeout(() => longPress(e.clientX, e.clientY, p, q), 520);
    if (tool && p && !['photo'].includes(tool)) startDraw(p, q);
  }
  function onMove(e) {
    if (!ptrs.has(e.pointerId)) return;
    const prev = ptrs.get(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    if (!gest) return;
    if (gest.type === 'pinch' && ptrs.size >= 2) {
      const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2;
      const nz = Math.max(0.3, Math.min(30, gest.z * d / gest.d)), r = $('pvView').getBoundingClientRect();
      const ox = (gest.cx - r.left - gest.tx) / gest.z, oy = (gest.cy - r.top - gest.ty) / gest.z;
      z = nz; tx = cx - r.left - ox * z; ty = cy - r.top - oy * z; clamp(); apply(); return;
    }
    const dx = e.clientX - gest.lx, dy = e.clientY - gest.ly; gest.lx = e.clientX; gest.ly = e.clientY;
    if (Math.hypot(e.clientX - gest.sx, e.clientY - gest.sy) > 9) { gest.moved = true; clearTimeout(lpTimer); }
    if (gest.type === 'move' || gest.type === 'resize') { dragSel(e); return; }
    if (gest.type === 'draw') { addDrawPoint(e); return; }
    if (gest.moved) { gest.type = 'pan'; tx += dx; ty += dy; vel = [dx, dy]; clamp(); apply(); }
    void prev;
  }
  function onUp(e) {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.delete(e.pointerId); clearTimeout(lpTimer); scheduleRender(150);
    if (!gest) return;
    if (gest.type === 'pinch') { if (ptrs.size === 0) { gest = null; scheduleRender(150); } else { const [k, v] = [...ptrs.entries()][0]; gest = { type: 'pan', sx: v[0], sy: v[1], lx: v[0], ly: v[1], moved: true }; void k; } return; }
    const g = gest; gest = null;
    if (g.type === 'draw' && g.erase && !g.moved) { tap(g); return; }
    if (g.type === 'draw') { endDraw(g); return; }
    if (g.type === 'move' || g.type === 'resize') { if (JSON.stringify(g.a) === g.start) undoS.pop(); else changed(); return; }
    if (g.type === 'pan') { startInertia(); scheduleRender(150); return; }
    if (g.type === 'lp') return;
    // appui court
    if (!g.moved && g.type === 'tap') tap(g, e);
  }
  function tap(g) {
    const now = performance.now();
    if (now - lastTap < 300 && !tool) { lastTap = 0; doubleTap(g.sx, g.sy); return; }
    lastTap = now;
    if (selId) { selId = null; closeSelBar(); redraw(); return; }
    if (!g.p) return;
    const a = hit(g.p, g.q, 10 / (z * g.p.scale));
    if (tool === 'eraser') { if (a) { pushUndo(); annots = annots.filter(x => x !== a); redraw(g.p.n); changed(); } return; }
    if (a && a.type === 'note' && !['cross', 'check', 'text', 'note', 'photo'].includes(tool)) { openNote(a); return; }
    if (tool === 'cross' || tool === 'check') { const r = R(tool); pushUndo(); annots.push({ id: nid(), page: g.p.n, type: tool, x: g.q[0], y: g.q[1], size: r.size, color: r.color, width: r.width, opacity: r.opacity }); noteRecent(tool); redraw(g.p.n); changed(); return; }
    if (tool === 'text') { editText(null, g.p, g.q); return; }
    if (tool === 'note') { openNote(null, g.p, g.q); return; }
    if (tool === 'photo') { pickPhoto(g.p, g.q); return; }
    if (a && a.type === 'acces' && (!tool || tool === 'acces')) { const ch = rec.ch, key = a.key; hideViewer().then(() => API.openAcces && API.openAcces(ch, key)); return; }
    if (tool === 'acces') { placeAcces(g.p, g.q); return; }
  }
  function doubleTap(cx, cy) {
    const r = $('pvView').getBoundingClientRect(), nz = z > 1.3 ? 1 : 2.5, ox = (cx - r.left - tx) / z, oy = (cy - r.top - ty) / z;
    z = nz; tx = cx - r.left - ox * z; ty = cy - r.top - oy * z; clamp(); apply(); scheduleRender(100);
  }
  function startInertia() {
    let [vx, vy] = vel; if (Math.hypot(vx, vy) < 2) return;
    const step = () => { vx *= 0.92; vy *= 0.92; tx += vx; ty += vy; clamp(); apply(); if (Math.hypot(vx, vy) > 0.5) inertia = requestAnimationFrame(step); else { inertia = null; scheduleRender(50); } };
    inertia = requestAnimationFrame(step);
  }
  function stopInertia() { if (inertia) cancelAnimationFrame(inertia); inertia = null; }
  function longPress(cx, cy, p, q) {
    if (!gest || gest.moved || ptrs.size !== 1) return;
    cancelDraw();
    if (p) { const a = hit(p, q, 12 / (z * p.scale)); if (a) { gest = { type: 'lp' }; select(a); if (navigator.vibrate) navigator.vibrate(20); return; } }
    gest = { type: 'lp' }; if (navigator.vibrate) navigator.vibrate(20);
    radial(cx, cy, p, q);
  }

  /* ---------- Dessin ---------- */
  let draft = null;
  const nid = () => API.uid();
  function startDraw(p, q) {
    if (tool === 'eraser') { gest.type = 'draw'; gest.erase = true; gest.p = p; gest.pushed = false; return; }
    if (!['ink', 'hl', 'line', 'arrow', 'rect', 'ellipse', 'cloud'].includes(tool)) return;
    const r = R(tool);
    draft = { id: nid(), page: p.n, type: tool, pts: [q, q.slice()], color: r.color, width: r.width, opacity: r.opacity };
    if (tool === 'ink' || tool === 'hl' || tool === 'cloud') draft.pts = [q];
    gest.type = 'drawWait'; gest.p = p;
  }
  function addDrawPoint(e) {
    const p = gest.p, [cx, cy] = toContent(e.clientX, e.clientY), q = toPdf(p, cx, cy);
    if (gest.erase) { erase(p, q); return; }
    if (!draft) return;
    if (draft.type === 'ink' || draft.type === 'hl' || draft.type === 'cloud') { const l = draft.pts[draft.pts.length - 1]; if (Math.hypot(q[0] - l[0], q[1] - l[1]) * p.scale * z > 1.5) draft.pts.push(q); }
    else draft.pts[1] = q;
    drawAnnots(p); drawOne(p, draft, p.svg);
  }
  // le geste devient un tracé dès que le doigt bouge (sinon c'est un appui ou un appui long)
  const _onMove = onMove;
  function cancelDraw() { if (draft) { const p = pages[draft.page]; draft = null; if (p) drawAnnots(p); } if (gest && (gest.type === 'draw' || gest.type === 'drawWait')) gest.type = 'tap'; }
  function endDraw() {
    if (!draft) { if (gest === null) return; }
    const d = draft; draft = null; if (!d) return;
    const p = pages[d.page];
    const big = d.pts.length > 1 && Math.hypot(d.pts[d.pts.length - 1][0] - d.pts[0][0], d.pts[d.pts.length - 1][1] - d.pts[0][1]) * p.scale * z > 6;
    if (d.type === 'cloud') { const [x0, y0, x1, y1] = [Math.min(...d.pts.map(q => q[0])), Math.min(...d.pts.map(q => q[1])), Math.max(...d.pts.map(q => q[0])), Math.max(...d.pts.map(q => q[1]))]; if (d.pts.length < 3 || Math.max(x1 - x0, y1 - y0) * p.scale * z < 12) { drawAnnots(p); return; } d.pts = simplify(d.pts, 1.2); }
    if ((d.type === 'ink' || d.type === 'hl' || d.type === 'cloud') ? d.pts.length > 1 : big) { pushUndo(); annots.push(d); noteRecent(d.type); changed(); }
    drawAnnots(p);
  }
  function simplify(pts, tol) { // Douglas-Peucker
    if (pts.length < 3) return pts;
    let md = 0, mi = 0; for (let i = 1; i < pts.length - 1; i++) { const d = segD(pts[i], pts[0], pts[pts.length - 1]); if (d > md) { md = d; mi = i; } }
    if (md <= tol) return [pts[0], pts[pts.length - 1]];
    return simplify(pts.slice(0, mi + 1), tol).slice(0, -1).concat(simplify(pts.slice(mi), tol));
  }
  function erase(p, q) {
    const r = Math.max(4, (R('eraser').width || 8)) / p.scale / Math.sqrt(z);
    let touched = false; const out = [];
    for (const a of annots) {
      if (a.page !== p.n) { out.push(a); continue; }
      if (a.type === 'ink' || a.type === 'hl') {
        if (!a.pts.some(pt => Math.hypot(pt[0] - q[0], pt[1] - q[1]) < r + a.width / 2)) { out.push(a); continue; }
        touched = true; let cur = [];
        for (const pt of a.pts) { if (Math.hypot(pt[0] - q[0], pt[1] - q[1]) < r + a.width / 2) { if (cur.length > 1) out.push({ ...a, id: nid(), pts: cur }); cur = []; } else cur.push(pt); }
        if (cur.length > 1) out.push({ ...a, id: nid(), pts: cur });
      } else if (strokes(a).some(s => s.some((pt, k) => k && segD(q, s[k - 1], pt) < r)) || (['ellipse', 'photo', 'text', 'note', 'acces'].includes(a.type) && (() => { const [x0, y0, x1, y1] = bbox(a); return q[0] >= x0 && q[0] <= x1 && q[1] >= y0 && q[1] <= y1; })())) touched = true;
      else out.push(a);
    }
    if (touched) { if (!gest.pushed) { pushUndo(); gest.pushed = true; } annots = out; drawAnnots(p); changed(); }
  }

  /* ---------- Sélection (appui long sur une annotation) ---------- */
  function select(a) { selId = a.id; setTool(null, true); redraw(a.page); openSelBar(a); }
  function openSelBar(a) {
    const b = $('pvSel'); b.hidden = false;
    b.querySelector('[data-s=edit]').hidden = !['text', 'note'].includes(a.type);
    b.querySelector('[data-s=color]').hidden = a.type === 'photo';
  }
  function closeSelBar() { $('pvSel').hidden = true; }
  function dragSel(e) {
    const a = gest.a, p = pages[a.page], [cx, cy] = toContent(e.clientX, e.clientY), q = toPdf(p, cx, cy);
    const s = JSON.parse(gest.start), q0 = gest.q;
    if (gest.type === 'move') {
      const dx = q[0] - q0[0], dy = q[1] - q0[1];
      Object.assign(a, s);
      if (a.pts) a.pts = s.pts.map(pt => [pt[0] + dx, pt[1] + dy]);
      if (a.x != null) { a.x = s.x + dx; a.y = s.y + dy; }
    } else {
      const [x0, y0, x1, y1] = gest.bb, A = toV(p, [x0, y0]), B = toV(p, [x1, y1]);
      const w0 = Math.abs(B[0] - A[0]) || 1, h0 = Math.abs(B[1] - A[1]) || 1, ox = Math.min(A[0], B[0]), oy = Math.min(A[1], B[1]);
      const lx = cx - p.left, ly = cy - p.top, k = Math.max(0.15, Math.max((lx - ox) / w0, (ly - oy) / h0));
      const O = p.vp.convertToPdfPoint(ox, oy), sc = pt => [O[0] + (pt[0] - O[0]) * k, O[1] + (pt[1] - O[1]) * k];
      Object.assign(a, s);
      if (a.pts) a.pts = s.pts.map(sc);
      if (a.type === 'cross' || a.type === 'check') { a.size = s.size * k; const c = sc([s.x, s.y]); a.x = c[0]; a.y = c[1]; }
      if (a.type === 'text') { a.size = Math.max(4, s.size * k); const c = sc([s.x, s.y]); a.x = c[0]; a.y = c[1]; }
    }
    drawAnnots(p);
  }

  /* ---------- Menu rond (appui long) ---------- */
  const RADIAL = ['ink', 'hl', 'cross', 'check', 'line', 'arrow', 'rect', 'ellipse', 'cloud', 'text', 'note', 'photo', 'acces'];
  function radial(cx, cy, p, q) {
    const m = $('pvRadial'), vw = innerWidth, vh = innerHeight, Rr = Math.min(134, (Math.min(vw, vh) - 70) / 2);
    const x = Math.max(Rr + 34, Math.min(vw - Rr - 34, cx)), y = Math.max(Rr + 34, Math.min(vh - Rr - 34, cy));
    m.innerHTML = `<div class="pv-rc" style="left:${x}px;top:${y}px"><button type="button" data-t="" class="pv-rmid" title="Main (défiler)">✋</button>` +
      RADIAL.map((t, i) => { const a = -Math.PI / 2 + i * 2 * Math.PI / RADIAL.length; return `<button type="button" data-t="${t}" class="${tool === t ? 'on' : ''}" style="left:${Math.cos(a) * Rr}px;top:${Math.sin(a) * Rr}px" title="${TOOLS[t].nom}"><b>${TOOLS[t].ico}</b><small>${TOOLS[t].nom}</small></button>`; }).join('') + '</div>';
    m.hidden = false;
    m.onclick = ev => {
      const b = ev.target.closest('button'); m.hidden = true; if (!b) return;
      const t = b.dataset.t || null; setTool(t);
      // outils « posés » : on les place tout de suite à l'endroit de l'appui
      if (p && q && (t === 'cross' || t === 'check')) tap({ p, q, sx: -999, sy: -999 });
      else if (p && q && t === 'text') editText(null, p, q);
      else if (p && q && t === 'note') openNote(null, p, q);
      else if (p && q && t === 'photo') pickPhoto(p, q);
      else if (p && q && t === 'acces') placeAcces(p, q);
    };
  }
  function setTool(t, keepSel) {
    tool = t; if (!keepSel) { selId = null; closeSelBar(); redraw(); }
    $('pvView').classList.toggle('drawing', !!t);
    paintBar();
  }

  /* ---------- Texte, notes, photo ---------- */
  // texte tapé directement sur le PDF ; la barre du haut ne sert qu'à la taille, Annuler et OK
  let ed = null;
  function editText(a, p, q) {
    if (ed) commitText();
    const r = R('text');
    if (a) { p = pages[a.page]; q = [a.x, a.y]; }
    const st = { a, p, q, size: Math.round((a && a.size) || r.size || 18), color: a ? a.color : r.color, opacity: a ? (a.opacity ?? 1) : r.opacity, font: (a && a.font) || r.font || 'helv', rot: a ? (a.rot || 0) : rotOf(p) };
    const ta = $('pvTextEd'); ta.value = a ? a.text : ''; ta.hidden = false;
    const f = FONTS[st.font] || FONTS.helv;
    Object.assign(ta.style, { fontFamily: f.css, fontWeight: f.b, color: st.color, opacity: st.opacity });
    ed = st; if (a) { a._edit = true; redraw(a.page); }
    const sz = $('pvTextSize'); sz.value = st.size;
    const look = () => { st.size = +sz.value; $('pvTextSizeV').textContent = sz.value; placeEd(); }; sz.oninput = look;
    $('pvTextMinus').onclick = () => { sz.value = Math.max(+sz.min, +sz.value - 1); look(); ta.focus(); }; $('pvTextPlus').onclick = () => { sz.value = Math.min(+sz.max, +sz.value + 1); look(); ta.focus(); };
    $('pvTextOk').onclick = () => commitText(); $('pvTextCancel').onclick = () => commitText(true);
    ta.oninput = placeEd;
    $('pvTextBar').hidden = false; look();
    ta.focus({ preventScroll: true }); setTimeout(() => { ta.focus({ preventScroll: true }); keepVisible(); }, 60);
  }
  function placeEd() {
    if (!ed) return; const { p, q } = ed, ta = $('pvTextEd'), V = toV(p, q), k = p.scale * z, fs = ed.size * k;
    const ang = (rotOf(p) - ed.rot + 360) % 360;
    Object.assign(ta.style, { left: (tx + (p.left + V[0]) * z) + 'px', top: (ty + (p.top + V[1]) * z - fs * 0.05) + 'px', fontSize: fs + 'px', lineHeight: (fs * 1.2) + 'px', transform: ang ? `rotate(${ang}deg)` : '' });
    ta.style.width = '1px'; ta.style.height = '1px';
    ta.style.width = Math.max(fs * 2, ta.scrollWidth + fs * 0.6) + 'px'; ta.style.height = Math.max(fs * 1.2, ta.scrollHeight) + 'px';
  }
  // le clavier ne doit pas cacher le texte en cours : on remonte la page juste ce qu'il faut
  function keepVisible() {
    if (!ed) return; const ta = $('pvTextEd'), r = ta.getBoundingClientRect(), vv = window.visualViewport, H = vv ? vv.height + vv.offsetTop : innerHeight;
    const bar = $('pvTextBar').getBoundingClientRect().bottom;
    if (r.bottom > H - 12) { ty -= r.bottom - (H - 12); apply(); placeEd(); }
    else if (r.top < bar + 6) { ty += bar + 6 - r.top; apply(); placeEd(); }
  }
  function commitText(cancel) {
    if (!ed) return; const st = ed; ed = null;
    const ta = $('pvTextEd'), v = ta.value.replace(/\s+$/, ''); ta.hidden = true; ta.blur(); $('pvTextBar').hidden = true;
    if (st.a) delete st.a._edit;
    if (!cancel && v) {
      const r = R('text'); if (!st.a && st.size !== r.size) { reglages.text = { ...R('text'), size: st.size }; saveReglages(); }
      if (st.a) { if (st.a.text !== v || st.a.size !== st.size) { pushUndo(); st.a.text = v; st.a.size = st.size; changed(); } }
      else { pushUndo(); annots.push({ id: nid(), page: st.p.n, type: 'text', x: st.q[0], y: st.q[1], text: v, size: st.size, color: st.color, width: 1, opacity: st.opacity, rot: st.rot, font: st.font }); noteRecent('text'); changed(); }
    }
    redraw();
  }
  function openNote(a, p, q) {
    const d = $('pvNoteDlg');
    $('pvNoteIn').value = a ? a.text || '' : ''; $('pvNoteDel').hidden = !a;
    $('pvNoteLink').textContent = '';
    if (a) { const l = (rec.liens || []).filter(x => x.page === a.page); if (l.length) $('pvNoteLink').textContent = 'Visible dans la fiche de : ' + l.map(x => accesNom(x.key)).join(', '); }
    d.showModal();
    $('pvNoteOk').onclick = () => {
      const v = $('pvNoteIn').value.trim(); d.close();
      if (a) { if (v !== a.text) { pushUndo(); a.text = v; changed(); } return; }
      if (!v) return; const r = R('note');
      pushUndo(); annots.push({ id: nid(), page: p.n, type: 'note', x: q[0], y: q[1], text: v, color: r.color, width: 1, opacity: 1 }); redraw(p.n); changed();
    };
    $('pvNoteDel').onclick = () => { d.close(); if (!a) return; pushUndo(); annots = annots.filter(x => x !== a); redraw(); changed(); };
  }
  function pickPhoto(p, q) {
    const inp = $('pvPhotoIn'); inp.value = '';
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      try {
        const url = await shrink(f), img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
        const id = 'img' + nid(); images[id] = url;
        const w = Math.min(160, p.page.view[2] * 0.4), h = w * img.height / img.width;
        pushUndo(); annots.push({ id: nid(), page: p.n, type: 'photo', img: id, pts: [[q[0], q[1] - h], [q[0] + w, q[1]]], rot: rotOf(p), color: '#000', width: 1, opacity: 1 }); redraw(p.n); changed();
      } catch (e) { API.toast('Photo illisible'); }
    };
    inp.click();
  }
  const shrink = file => new Promise((res, rej) => {
    const img = new Image(); img.onload = () => {
      const k = Math.min(1, 1280 / Math.max(img.width, img.height)), cv = document.createElement('canvas');
      cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k); cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(img.src); res(cv.toDataURL('image/jpeg', 0.8));
    }; img.onerror = rej; img.src = URL.createObjectURL(file);
  });

  /* ---------- Barre d'outils, couleurs ---------- */
  function paintBar() {
    $('pvUndo').disabled = !undoS.length; $('pvRedo').disabled = !redoS.length;
    $('pvEraser').classList.toggle('on', tool === 'eraser');
    const t = tool && tool !== 'eraser' ? tool : null;
    $('pvTool').innerHTML = t ? `<b>${TOOLS[t].ico}</b><small>${TOOLS[t].nom}</small>` : '<b>✋</b><small>Main</small>';
    $('pvTool').classList.toggle('on', !!t);
    const r = R(tool || 'ink');
    $('pvColor').style.setProperty('--c', r.color);
    $('pvHide').classList.toggle('on', hide); $('pvHide').innerHTML = hide ? '<b>🙈</b><small>Masquées</small>' : '<b>👁</b><small>Annot.</small>';
    $('pvSave').classList.toggle('dirty', dirty);
  }
  function undo() { if (!undoS.length) return; redoS.push(snapshot()); const s = JSON.parse(undoS.pop()); annots = s.annots; const rotCh = JSON.stringify(s.userRot) !== JSON.stringify(userRot); userRot = s.userRot; selId = null; closeSelBar(); if (rotCh) layout(); else redraw(); changed(); }
  function redo() { if (!redoS.length) return; undoS.push(snapshot()); const s = JSON.parse(redoS.pop()); annots = s.annots; const rotCh = JSON.stringify(s.userRot) !== JSON.stringify(userRot); userRot = s.userRot; selId = null; closeSelBar(); if (rotCh) layout(); else redraw(); changed(); }
  function openColors(t0) {
    const t = t0 || tool || 'ink', r = R(t), k = TOOLS[t].kind, P = $('pvColors');
    P.hidden = false;
    const fontRow = t === 'text' ? `<div class="pv-fonts">${Object.entries(FONTS).map(([k, f]) => `<button type="button" data-font="${k}" class="${(r.font || 'helv') === k ? 'on' : ''}" style="font-family:${f.css.replace(/"/g, "'")};font-weight:${f.b}">${f.nom}</button>`).join('')}</div>` : '';
    P.innerHTML = `<div class="pv-ph"><b>${TOOLS[t].ico} ${TOOLS[t].nom}</b></div><div class="pv-cgrid"><div class="pv-ccol">
      <div class="pv-quick">${QUICK.map(c => `<button type="button" data-col="${c}" style="background:${c}" class="${c === r.color ? 'on' : ''}"></button>`).join('')}<button type="button" data-c="adv" class="pv-adv" title="Couleur avancée">🎨</button></div>
      <div class="pv-wheel" hidden><canvas width="220" height="220"></canvas><label>Luminosité<input type="range" min="10" max="100" value="100" data-c="lum"></label></div>
      ${recents.length ? `<div class="pv-rec"><span>Derniers :</span>${recents.map((x, i) => `<button type="button" data-rec="${i}"><i style="background:${x.color};opacity:${x.opacity};height:${Math.max(2, Math.min(14, x.width * 1.4))}px"></i></button>`).join('')}</div>` : ''}
      </div><div class="pv-ccol">${fontRow}
      ${k === 'stroke' || k === 'size' || k === 'eraser' ? `<label>Épaisseur <span>${(+r.width).toFixed(1)}</span><input type="range" min="0.5" max="${t === 'hl' ? 30 : 20}" step="0.5" value="${r.width}" data-c="width"></label>` : ''}
      ${k === 'size' ? `<label>Taille <span>${Math.round(r.size)}</span><input type="range" min="4" max="48" step="1" value="${r.size}" data-c="size"></label>` : ''}
      ${k !== 'eraser' && k !== 'none' ? `<label>Opacité <span>${Math.round(r.opacity * 100)} %</span><input type="range" min="10" max="100" step="5" value="${Math.round(r.opacity * 100)}" data-c="opacity"></label>` : ''}
      <svg class="pv-prev" viewBox="0 0 200 36"><path d="M10 26 C 50 2, 90 34, 130 14 S 180 10, 190 18" fill="none" stroke="${r.color}" stroke-opacity="${r.opacity}" stroke-width="${Math.max(1, r.width * 1.4)}" stroke-linecap="round"/></svg></div></div>`;
    const set = (o) => { reglages[t] = { ...R(t), ...o }; saveReglages(); paintBar(); applySel(o); openColors(t); };
    P.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.font) { set({ font: b.dataset.font }); return; }
      if (b.dataset.col) set({ color: b.dataset.col });
      if (b.dataset.c === 'adv') { const w = P.querySelector('.pv-wheel'); w.hidden = !w.hidden; if (!w.hidden) drawWheel(w, t, set); }
      if (b.dataset.rec) set(recents[+b.dataset.rec]);
    };
    for (const i of P.querySelectorAll('input[type=range]')) {
      i.oninput = () => { i.previousElementSibling.textContent = i.dataset.c === 'opacity' ? i.value + ' %' : i.dataset.c === 'size' ? i.value : (+i.value).toFixed(1); const pv = P.querySelector('.pv-prev path'); if (i.dataset.c === 'width') pv.setAttribute('stroke-width', Math.max(1, i.value * 1.4)); if (i.dataset.c === 'opacity') pv.setAttribute('stroke-opacity', i.value / 100); };
      i.onchange = () => { if (i.dataset.c === 'lum') return; const v = +i.value; reglages[t] = { ...R(t), [i.dataset.c]: i.dataset.c === 'opacity' ? v / 100 : v }; saveReglages(); paintBar(); applySel({ [i.dataset.c]: i.dataset.c === 'opacity' ? v / 100 : v }); };
    }
  }
  function applySel(o) { // réglage appliqué aussi à l'annotation sélectionnée
    const a = annots.find(x => x.id === selId); if (!a) return;
    pushUndo(); for (const k of ['color', 'width', 'opacity', 'size', 'font']) if (o[k] != null && (k !== 'size' || a.size != null) && (k !== 'font' || a.type === 'text')) a[k] = o[k]; redraw(a.page); changed();
  }
  function drawWheel(w, t, set) {
    const cv = w.querySelector('canvas'), c = cv.getContext('2d'), R0 = 108, lum = w.querySelector('input');
    const paint = () => {
      const img = c.createImageData(220, 220), L = lum.value / 100;
      for (let y = 0; y < 220; y++) for (let x = 0; x < 220; x++) {
        const dx = x - 110, dy = y - 110, d = Math.hypot(dx, dy), i = (y * 220 + x) * 4;
        if (d > R0) { img.data[i + 3] = 0; continue; }
        const [r, g, b] = hsv((Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360, d / R0, L); img.data.set([r, g, b, 255], i);
      }
      c.putImageData(img, 0, 0);
    };
    paint(); lum.oninput = paint;
    const pick = e => { const r = cv.getBoundingClientRect(), x = (e.clientX - r.left) * 220 / r.width - 110, y = (e.clientY - r.top) * 220 / r.height - 110, d = Math.hypot(x, y); if (d > R0) return; const [rr, gg, bb] = hsv((Math.atan2(y, x) * 180 / Math.PI + 360) % 360, d / R0, lum.value / 100); set({ color: '#' + [rr, gg, bb].map(v => v.toString(16).padStart(2, '0')).join('') }); };
    cv.onclick = pick;
  }
  function hsv(h, s, v) { const f = n => { const k = (n + h / 60) % 6; return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)))); }; return [f(5), f(3), f(1)]; }

  /* ---------- Panneaux : miniatures, recherche, liste, menu ---------- */
  function closePanels() { for (const id of ['pvDocs', 'pvColors', 'pvThumbs', 'pvList', 'pvMore', 'pvSearch', 'pvRadial', 'pvSel']) $(id).hidden = true; }
  async function openThumbs() {
    const P = $('pvThumbs'); closePanels(); P.hidden = false;
    P.innerHTML = '<div class="pv-ph"><b>Pages</b></div><div class="pv-tgrid"></div>';
    const grid = P.querySelector('.pv-tgrid');
    for (const p of pages) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'pv-th' + (p.n === curPage() ? ' on' : '');
      b.innerHTML = `<canvas></canvas><span>${p.n + 1}</span>`; grid.appendChild(b);
      b.onclick = () => { P.hidden = true; gotoPage(p.n); };
    }
    const btns = [...grid.children];
    for (const p of pages) {
      if (P.hidden) return;
      const vp = p.page.getViewport({ scale: 140 / p.page.getViewport({ scale: 1, rotation: rotOf(p) }).width, rotation: rotOf(p) }), cv = btns[p.n].querySelector('canvas');
      cv.width = vp.width; cv.height = vp.height; await p.page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
    }
  }
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  async function runSearch() {
    const q = norm($('pvQ').value.trim()); for (const p of pages) p.hits.innerHTML = '';
    searchHits = []; searchIdx = -1; if (q.length < 2) { $('pvQn').textContent = ''; return; }
    $('pvQn').textContent = '…';
    for (const p of pages) {
      if (!p.text) p.text = await p.page.getTextContent();
      for (const it of p.text.items) {
        const s = norm(it.str); let i = s.indexOf(q);
        while (i >= 0) {
          const [a, b, , d, e, f] = it.transform, L = s.length || 1, w = it.width, h = Math.hypot(b, d) || it.height || 10;
          const x0 = e + w * i / L, x1 = e + w * (i + q.length) / L, ang = Math.atan2(b, a);
          searchHits.push({ p, pts: [[x0, f - h * 0.2], [x1, f + h * 0.85]], ang });
          i = s.indexOf(q, i + 1);
        }
      }
    }
    for (const a of annots) {
      if ((a.type === 'text' || a.type === 'note' || a.type === 'acces') && norm(a.type === 'acces' ? a.label : a.text).includes(q) && pages[a.page]) {
        const [x0, y0, x1, y1] = bbox(a.type === 'acces' ? pinLabel(a) : a); searchHits.push({ p: pages[a.page], pts: [[x0 - 2, y0 - 2], [x1 + 2, y1 + 2]], annot: a });
      }
    }
    searchHits = searchHits.map((h, i) => [h, i]).sort((x, y) => x[0].p.n - y[0].p.n || x[1] - y[1]).map(x => x[0]);
    for (const h of searchHits) { const A = toV(h.p, h.pts[0]), B = toV(h.p, h.pts[1]); el('rect', { x: Math.min(A[0], B[0]), y: Math.min(A[1], B[1]), width: Math.abs(B[0] - A[0]), height: Math.abs(B[1] - A[1]), fill: '#facc15', 'fill-opacity': 0.45 }, h.p.hits); }
    $('pvQn').textContent = searchHits.length ? `0 / ${searchHits.length}` : 'aucun résultat';
    if (searchHits.length) nextHit(1);
  }
  function nextHit(d) {
    if (!searchHits.length) return; searchIdx = (searchIdx + d + searchHits.length) % searchHits.length;
    const h = searchHits[searchIdx], A = toV(h.p, h.pts[0]);
    if (z < 1.6) z = 1.8; const v = $('pvView');
    tx = -(h.p.left + A[0]) * z + v.clientWidth / 2; ty = -(h.p.top + A[1]) * z + v.clientHeight / 2; clamp(); apply(); scheduleRender(60);
    $('pvQn').textContent = `${searchIdx + 1} / ${searchHits.length}`;
    for (const p of pages) for (const r of p.hits.querySelectorAll('rect')) r.setAttribute('fill', '#facc15');
    const all = searchHits.filter(x => x.p === h.p), k = all.indexOf(h), r = h.p.hits.querySelectorAll('rect')[k]; if (r) r.setAttribute('fill', '#f97316');
  }
  const TYPE_NOM = t => TOOLS[t] ? TOOLS[t].nom : t;
  function openList() {
    const P = $('pvList'); closePanels(); P.hidden = false;
    const list = annots.slice().sort((a, b) => a.page - b.page);
    P.innerHTML = `<div class="pv-ph"><b>Annotations (${list.length})</b></div>` +
      (list.length ? '<div class="pv-lst">' + list.map(a => `<div class="pv-li"><button type="button" data-id="${a.id}"><span class="pv-lp">p. ${a.page + 1}</span><span>${TOOLS[a.type] ? TOOLS[a.type].ico : ''} ${TYPE_NOM(a.type)}</span><i style="background:${a.color}"></i>${a.type === 'acces' ? `<em>${API.esc(a.label || '')}</em>` : a.text ? `<em>${API.esc(a.text.slice(0, 80))}</em>` : ''}</button><button type="button" class="pv-ldel" data-del="${a.id}" title="Supprimer cette annotation">✕</button></div>`).join('') + '</div><button type="button" class="pv-lall" data-all="1">✕ Tout supprimer</button>' : '<p class="pv-empty">Aucune annotation.</p>');
    P.onclick = e => {
      const d = e.target.closest('[data-del]'), all = e.target.closest('[data-all]');
      if (d) { pushUndo(); annots = annots.filter(x => x.id !== d.dataset.del); if (selId === d.dataset.del) selId = null; redraw(); changed(); openList(); return; }
      if (all && confirm(`Supprimer les ${annots.length} annotations de ce PDF ?\n(Tu peux encore annuler avec ↶ tant que tu n'as pas fermé le PDF.)`)) { pushUndo(); annots = []; selId = null; redraw(); changed(); openList(); }
    };
    for (const b of P.querySelectorAll('[data-id]')) b.onclick = () => {
      const a = annots.find(x => x.id === b.dataset.id); if (!a) return;
      for (const o of P.querySelectorAll('[data-id]')) o.classList.toggle('on', o === b);
      // l'annotation est placée dans la partie visible au-dessus de la liste, qui reste ouverte
      const p = pages[a.page], [x0, y0, x1, y1] = bbox(a), v = $('pvView'), vr = v.getBoundingClientRect(), pr = P.getBoundingClientRect();
      const free = Math.max(80, Math.min(vr.bottom, pr.top) - vr.top);
      centerOn(p, [(x0 + x1) / 2, (y0 + y1) / 2], (free / 2) / v.clientHeight);
      selId = a.id; redraw(); openSelBar(a); $('pvSel').hidden = true;
    };
  }
  function openMore() {
    const P = $('pvMore'); closePanels(); P.hidden = false;
    const l = rec.liens || [];
    P.innerHTML = `<div class="pv-ph"><b>Plus</b></div>
      <div class="pv-rotrow"><span>Pivoter cette page</span><button type="button" data-m="rotp" data-d="270" title="Sens inverse">↺</button><button type="button" data-m="rotp" data-d="90" title="Sens horaire">↻</button></div>
      <div class="pv-rotrow"><span>Pivoter tout le document</span><button type="button" data-m="rotd" data-d="270" title="Sens inverse">↺</button><button type="button" data-m="rotd" data-d="90" title="Sens horaire">↻</button></div>
      <button type="button" data-m="night">${night ? '☀ Mode jour' : '🌙 Mode nuit'}</button>
      <button type="button" data-m="full">⛶ Plein écran</button>
      <button type="button" data-m="list">☰ Liste des annotations</button>
      <button type="button" data-m="link">🔗 Lier cette page à un accès</button>
      ${l.length ? `<div class="pv-links">${l.map((x, i) => `<span>p. ${x.page + 1} → ${API.esc(accesNom(x.key))} <button type="button" data-unl="${i}">retirer</button></span>`).join('')}</div>` : ''}
      <button type="button" data-m="img">🖼 Exporter la page en image</button>
      <button type="button" data-m="share">📤 Partager le PDF annoté</button>
      <button type="button" data-m="other">📄 Ouvrir avec une autre appli</button>`;
    P.onclick = async e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.unl != null) { rec.liens.splice(+b.dataset.unl, 1); await persistRec(); openMore(); return; }
      const m = b.dataset.m;
      if (m === 'rotp' || m === 'rotd') { pushUndo(); const cur = curPage(), d = +b.dataset.d; for (const p of pages) if (m === 'rotd' || p.n === cur) userRot[p.n] = ((userRot[p.n] || 0) + d) % 360; layout(); gotoPage(cur, true); changed(); return; }
      P.hidden = true;
      if (m === 'night') { night = !night; $('dlgPdf').classList.toggle('pv-night', night); }
      if (m === 'full') fullscreen(true);
      if (m === 'list') openList();
      if (m === 'link') linkAcces();
      if (m === 'img') exportImage();
      if (m === 'share') share();
      if (m === 'other') shareFile(rec.blob, rec.nom, 'Ouvrir avec…');
    };
  }
  function fullscreen(on) {
    $('dlgPdf').classList.toggle('pv-full', on); $('pvExitFull').hidden = !on;
    try { if (on && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => { }); else if (!on && document.fullscreenElement) document.exitFullscreen().catch(() => { }); } catch (e) { }
    setTimeout(() => layout(), 250);
  }

  /* ---------- Liens avec les accès ---------- */
  function accesNom(key) { const c = API.chantier(), a = c && c.acces.find(x => x.key === key); return a ? a.nom + (isFinite(a.pk) ? ' (PK ' + API.fmtPK(a.pk) + ')' : '') : 'accès retiré'; }
  function placeAcces(p, q) {
    chooseAcces('Placer un accès sur ce point', key => {
      const c = API.chantier(), ac = c && c.acces.find(x => x.key === key);
      pushUndo(); annots.push({ id: nid(), page: p.n, type: 'acces', x: q[0], y: q[1], key, label: ac ? ac.nom : 'Accès', color: R('acces').color, width: 1, opacity: 1, rot: rotOf(p) });
      redraw(p.n); changed(); API.toast('Point placé : il s\'ouvre depuis la fiche de l\'accès (pense à enregistrer).', 4500);
    });
  }
  function linkAcces() {
    const page = curPage();
    chooseAcces(`Lier la page ${page + 1} à un accès`, async key => {
      rec.liens = (rec.liens || []).filter(x => !(x.key === key && x.page === page)); rec.liens.push({ key, page });
      await persistRec(); API.toast('Page liée : elle s\'ouvre depuis la fiche de l\'accès.', 4000);
    });
  }
  function chooseAcces(titre, done) {
    const c = API.chantier(); if (!c || !c.acces.length) return API.toast("Ce chantier n'a pas encore d'accès.");
    const d = $('pvLinkDlg');
    $('pvLinkTitle').textContent = titre;
    const paint = () => {
      const q = norm($('pvLinkQ').value);
      const list = c.acces.filter(a => !q || norm(a.nom + ' ' + (isFinite(a.pk) ? API.fmtPK(a.pk) : '')).includes(q)).sort((a, b) => (a.pk || 0) - (b.pk || 0));
      $('pvLinkList').innerHTML = list.map(a => `<button type="button" data-k="${API.esc(a.key)}">${API.esc(a.nom)}<small>${isFinite(a.pk) ? 'PK ' + API.fmtPK(a.pk) : ''}</small></button>`).join('') || '<p class="pv-empty">Aucun accès.</p>';
      for (const b of $('pvLinkList').querySelectorAll('[data-k]')) b.onclick = () => { d.close(); done(b.dataset.k); };
    };
    $('pvLinkQ').value = ''; $('pvLinkQ').oninput = paint; paint(); d.showModal();
  }
  async function persistRec() { const all = await API.DB.all('docs'), r = all.find(x => x.id === rec.id); if (!r) return; r.liens = rec.liens; await API.DB.put('docs', r); }

  /* ---------- Enregistrement (pdf-lib) ---------- */
  const rgb01 = hex => { const n = parseInt(hex.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
  async function buildPdf(st) {
    const _rec = st ? st.rec : rec, _an = st ? st.annots : annots, _img = st ? st.images : images, _ur = st ? st.userRot : userRot;
    const L = await loadPdfLib(), { PDFDocument, StandardFonts, rgb, degrees, LineCapStyle, PDFName, PDFString, PDFHexString } = L;
    const out = await PDFDocument.load(await (_rec.src || _rec.blob).arrayBuffer(), { ignoreEncryption: true });
    const fonts = {}, pgs = out.getPages(), imgCache = {};
    const fontOf = async a => { const f = FT(a); return fonts[f.std] || (fonts[f.std] = await out.embedFont(StandardFonts[f.std])); };
    const safe = (font, s) => [...s].map(ch => { try { font.encodeText(ch); return ch; } catch (e) { return '?'; } }).join('');
    const drawTxt = async (pg, a) => {
      const font = await fontOf(a), [r, g, b] = rgb01(a.color || '#000000'), t = (a.rot || 0) * Math.PI / 180;
      (a.text || '').split('\n').forEach((line, i) => { const v = -a.size * (0.85 + 1.2 * i); pg.drawText(safe(font, line), { x: a.x - v * Math.sin(t), y: a.y + v * Math.cos(t), size: a.size, font, color: rgb(r, g, b), opacity: a.opacity ?? 1, rotate: degrees(a.rot || 0) }); });
    };
    pgs.forEach((pg, n) => { if (_ur[n]) pg.setRotation(degrees(((pg.getRotation().angle || 0) + _ur[n]) % 360)); });
    for (const a of _an) {
      const pg = pgs[a.page]; if (!pg) continue;
      const [r, g, b] = rgb01(a.color || '#000000'), color = rgb(r, g, b), op = a.opacity ?? 1;
      if (a.type === 'ellipse') { const [p, q] = a.pts; pg.drawEllipse({ x: (p[0] + q[0]) / 2, y: (p[1] + q[1]) / 2, xScale: Math.abs(q[0] - p[0]) / 2, yScale: Math.abs(q[1] - p[1]) / 2, borderColor: color, borderWidth: a.width, borderOpacity: op }); continue; }
      if (a.type === 'text') { await drawTxt(pg, a); continue; }
      if (a.type === 'acces') {
        const d = pinPts(a).map((q, i) => (i ? 'L' : 'M') + q[0].toFixed(2) + ' ' + (-q[1]).toFixed(2)).join(' ') + ' Z';
        pg.drawSvgPath(d, { x: 0, y: 0, color, borderColor: rgb(1, 1, 1), borderWidth: 1 });
        const [c] = rotPts(a, [[0, PIN * 0.66]]); pg.drawCircle({ x: c[0], y: c[1], size: PIN * 0.14, color: rgb(1, 1, 1) });
        const L = pinLabel(a), [x0, y0, x1, y1] = bbox(L); pg.drawRectangle({ x: x0 - 2, y: y0 - 1, width: x1 - x0 + 4, height: y1 - y0 + 2, color: rgb(1, 1, 1), opacity: 0.85 });
        await drawTxt(pg, L); continue;
      }
      if (a.type === 'note') {
        const annot = out.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [a.x, a.y - NOTE, a.x + NOTE, a.y], Contents: PDFHexString.fromText(a.text || ''), Name: 'Comment', C: [r, g, b], F: 4, Open: false, T: PDFHexString.fromText('Accès chantier') });
        pg.node.addAnnot(out.context.register(annot)); void PDFName; void PDFString; continue;
      }
      if (a.type === 'photo') {
        const src = _img[a.img]; if (!src) continue;
        const im = imgCache[a.img] || (imgCache[a.img] = await out.embedJpg(await (await fetch(src)).arrayBuffer()));
        const x0 = Math.min(a.pts[0][0], a.pts[1][0]), x1 = Math.max(a.pts[0][0], a.pts[1][0]), y0 = Math.min(a.pts[0][1], a.pts[1][1]), y1 = Math.max(a.pts[0][1], a.pts[1][1]), W = x1 - x0, H = y1 - y0, rot = (a.rot || 0) % 360;
        const o = rot === 90 ? { x: x1, y: y0, width: H, height: W } : rot === 180 ? { x: x1, y: y1, width: W, height: H } : rot === 270 ? { x: x0, y: y1, width: H, height: W } : { x: x0, y: y0, width: W, height: H };
        pg.drawImage(im, { ...o, rotate: degrees(rot) }); continue;
      }
      for (const s of strokes(a)) {
        if (s.length < 2) continue;
        const d = s.map((q, i) => (i ? 'L' : 'M') + q[0].toFixed(2) + ' ' + (-q[1]).toFixed(2)).join(' ');
        pg.drawSvgPath(d, { x: 0, y: 0, borderColor: color, borderWidth: a.width, borderOpacity: op, borderLineCap: a.type === 'hl' ? LineCapStyle.Butt : LineCapStyle.Round });
      }
    }
    return new Blob([await out.save()], { type: 'application/pdf' });
  }
  async function save(force) {
    if (!dirty && !force && rec.src) { API.toast('Déjà enregistré'); return true; }
    if (rec.src) return doSave('update');
    return new Promise(res => {
      const d = $('pvSaveDlg'); d.showModal();
      d.onclick = async e => { const b = e.target.closest('button'); if (!b) return; d.close(); if (b.dataset.v === 'cancel') return res(false); if (b.dataset.v === 'replace' && !confirm('Remplacer l\'original par la version annotée ? Tes annotations resteront modifiables.')) return res(false); res(await doSave(b.dataset.v)); };
    });
  }
  async function doSave(mode) {
    $('pvSave').classList.add('busy');
    try {
      const blob = await buildPdf(), all = await API.DB.all('docs'), r = all.find(x => x.id === rec.id);
      const data = { annots, images: usedImages(), rot: userRot, brouillon: null, modifie: Date.now() };
      if (mode === 'copy') {
        const nom = rec.nom.replace(/\.pdf$/i, '') + ' (annoté).pdf';
        const n = { id: API.uid(), ch: rec.ch, nom, taille: blob.size, ajout: Date.now(), blob, src: rec.src || rec.blob, ...data, liens: rec.liens || [] };
        await API.DB.put('docs', n); if (r) { r.brouillon = null; await API.DB.put('docs', r); }
        rec = n; $('pvTitle').textContent = nom; API.toast('Copie annotée enregistrée : ' + nom, 4000);
      } else {
        Object.assign(r, data, { blob, taille: blob.size, src: r.src || r.blob }); await API.DB.put('docs', r); rec = r;
        API.toast(mode === 'replace' ? 'Original remplacé par la version annotée' : 'Enregistré');
      }
      savedJSON = snapshot(); dirty = false; paintBar(); paintTabs(); API.onDocs && API.onDocs(); return true;
    } catch (e) { API.toast('Enregistrement impossible : ' + e.message, 5000); return false; }
    finally { $('pvSave').classList.remove('busy'); }
  }
  async function shareFile(blob, nom, title) {
    const f = new File([blob], nom, { type: blob.type || 'application/pdf' });
    try { if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f], title }); return; } } catch (e) { if (e.name === 'AbortError') return; }
    const u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = nom; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);
  }
  async function share() {
    try { const blob = annots.length || Object.keys(userRot).length ? await buildPdf() : rec.blob; await shareFile(blob, rec.nom.replace(/\.pdf$/i, '') + (annots.length ? ' (annoté)' : '') + '.pdf', rec.nom); }
    catch (e) { API.toast('Partage impossible : ' + e.message); }
  }
  async function exportImage() {
    const p = pages[curPage()], k = 2.5, vp = p.page.getViewport({ scale: p.scale * k, rotation: rotOf(p) }), cv = document.createElement('canvas');
    cv.width = vp.width; cv.height = vp.height; const c = cv.getContext('2d');
    await p.page.render({ canvasContext: c, viewport: vp }).promise;
    if (!hide) {
      const svg = p.svg.cloneNode(true); svg.setAttribute('width', cv.width); svg.setAttribute('height', cv.height);
      const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
      await new Promise(r => { img.onload = r; img.onerror = r; }); try { c.drawImage(img, 0, 0, cv.width, cv.height); } catch (e) { }
    }
    cv.toBlob(b => shareFile(b, rec.nom.replace(/\.pdf$/i, '') + ` - page ${p.n + 1}.png`, 'Page ' + (p.n + 1)), 'image/png');
  }

  /* ---------- Branchements ---------- */
  function init(api) {
    API = api;
    const v = $('pvView');
    v.addEventListener('pointerdown', onDown); v.addEventListener('pointermove', e => {
      if (gest && gest.type === 'drawWait' && Math.hypot(e.clientX - gest.sx, e.clientY - gest.sy) > 4) { gest.type = 'draw'; clearTimeout(lpTimer); }
      if (gest && gest.type === 'draw' && !gest.erase && !draft) return; _onMove(e);
    });
    v.addEventListener('contextmenu', e => e.preventDefault());
    v.addEventListener('pointerup', onUp); v.addEventListener('pointercancel', onUp);
    v.addEventListener('wheel', e => { e.preventDefault(); renderGen++; stopRender(); if (e.ctrlKey) { const r = v.getBoundingClientRect(), nz = Math.max(0.3, Math.min(30, z * (e.deltaY < 0 ? 1.1 : 0.9))), ox = (e.clientX - r.left - tx) / z, oy = (e.clientY - r.top - ty) / z; z = nz; tx = e.clientX - r.left - ox * z; ty = e.clientY - r.top - oy * z; } else { ty -= e.deltaY; tx -= e.deltaX; } clamp(); apply(); scheduleRender(150); }, { passive: false });
    $('pvClose').onclick = hideViewer;
    $('dlgPdf').addEventListener('cancel', e => { e.preventDefault(); hideViewer(); });
    $('pvTabs').onclick = e => { const x = e.target.closest('[data-x]'); if (x) { closeTab(+x.dataset.x); return; } if (e.target.closest('[data-add]')) { const P = $('pvDocs'); if (!P.hidden) P.hidden = true; else pickDoc(); return; } const t = e.target.closest('[data-i]'); if (t) switchTo(+t.dataset.i); };
    $('pvDock').onclick = () => { if (tabs.length) switchTo(cur >= 0 ? cur : 0); };
    $('pvUndo').onclick = undo; $('pvRedo').onclick = redo;
    $('pvEraser').onclick = () => setTool(tool === 'eraser' ? null : 'eraser');
    $('pvTool').onclick = () => { if (tool && tool !== 'eraser') setTool(null); else { const r = $('pvTool').getBoundingClientRect(); radial(r.left + r.width / 2, r.top - 130, null, null); } };
    const toggle = (id, fn) => () => { const P = $(id); if (!P.hidden) { P.hidden = true; return; } closePanels(); fn(); };
    $('pvColor').onclick = toggle('pvColors', () => openColors());
    $('pvHide').onclick = () => { hide = !hide; redraw(); paintBar(); };
    $('pvSave').onclick = () => save(true);
    $('pvThumbBtn').onclick = toggle('pvThumbs', openThumbs); $('pvListBtn').onclick = toggle('pvList', openList); $('pvMoreBtn').onclick = toggle('pvMore', openMore);
    $('pvFitBtn').onclick = fitPage;
    // bouton de la barre allumé tant que son panneau est ouvert
    const marks = { pvSearch: 'pvSearchBtn', pvThumbs: 'pvThumbBtn', pvList: 'pvListBtn', pvMore: 'pvMoreBtn', pvColors: 'pvColor' };
    const mo = new MutationObserver(() => { for (const [pId, bId] of Object.entries(marks)) $(bId).classList.toggle('open', !$(pId).hidden); });
    for (const pId in marks) mo.observe($(pId), { attributes: true, attributeFilter: ['hidden'] });
    $('pvSearchBtn').onclick = () => { const P = $('pvSearch'); const h = P.hidden; closePanels(); P.hidden = !h; if (h) setTimeout(() => $('pvQ').focus(), 50); };
    $('pvQ').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); searchHits.length && $('pvQ').dataset.q === $('pvQ').value ? nextHit(1) : ($('pvQ').dataset.q = $('pvQ').value, runSearch()); } };
    $('pvQgo').onclick = () => { $('pvQ').dataset.q = $('pvQ').value; runSearch(); };
    $('pvQprev').onclick = () => nextHit(-1); $('pvQnext').onclick = () => nextHit(1);
    $('pvExitFull').onclick = () => fullscreen(false);
    $('pvSel').onclick = e => {
      const b = e.target.closest('button'); if (!b) return; const a = annots.find(x => x.id === selId); if (!a) return;
      const s = b.dataset.s;
      if (s === 'del') { pushUndo(); annots = annots.filter(x => x !== a); selId = null; closeSelBar(); redraw(a.page); changed(); }
      if (s === 'dup') { pushUndo(); const c = JSON.parse(JSON.stringify(a)); c.id = nid(); const dx = 12, dy = -12; if (c.pts) c.pts = c.pts.map(p => [p[0] + dx, p[1] + dy]); if (c.x != null) { c.x += dx; c.y += dy; } annots.push(c); selId = c.id; redraw(a.page); changed(); }
      if (s === 'edit') { if (a.type === 'text') editText(a); else openNote(a); }
      if (s === 'color') openColors(a.type in TOOLS ? a.type : 'ink');
      if (s === 'ok') { selId = null; closeSelBar(); redraw(a.page); }
    };
    $('pvNoteCancel').onclick = () => $('pvNoteDlg').close();
    $('pvLinkClose').onclick = () => $('pvLinkDlg').close();
    if (window.visualViewport) visualViewport.addEventListener('resize', () => setTimeout(keepVisible, 50));
    addEventListener('resize', placeTabs);
    addEventListener('resize', () => { if (!$('dlgPdf').open || !pages.length) return; const w = $('pvView').clientWidth; if (Math.abs(w - lastW) < 2) { clamp(); apply(); return; } lastW = w; const cur = curPage(); layout(); gotoPage(cur, true); });
  }
  // notes des pages liées à un accès (affichées dans sa fiche)
  async function liensDe(key, chId) {
    const out = [];
    for (const d of await API.DB.all('docs')) {
      if (d.ch !== chId) continue;
      const an = (d.brouillon && d.brouillon.annots) || d.annots || [];
      for (const l of d.liens || []) if (l.key === key) out.push({ id: d.id, nom: d.nom, page: l.page, notes: an.filter(a => a.type === 'note' && a.page === l.page && a.text).map(a => a.text) });
      for (const a of an) if (a.type === 'acces' && a.key === key) out.push({ id: d.id, nom: d.nom, page: a.page, pt: [a.x, a.y], notes: [] });
    }
    return out;
  }
  // retire depuis la fiche d'un accès : le lien de page, ou l'épingle posée sur le PDF (le PDF enregistré est refait)
  async function retirerLien(l, key) {
    const all = await API.DB.all('docs'), r = all.find(d => d.id === l.id); if (!r) return;
    const keep = a => !(a.type === 'acces' && a.key === key && a.page === l.page && (!l.pt || (Math.abs(a.x - l.pt[0]) < 0.01 && Math.abs(a.y - l.pt[1]) < 0.01)));
    if (!l.pt) { r.liens = (r.liens || []).filter(x => !(x.key === key && x.page === l.page)); await API.DB.put('docs', r); }
    else {
      if (r.brouillon && r.brouillon.annots) r.brouillon.annots = r.brouillon.annots.filter(keep);
      if ((r.annots || []).some(a => !keep(a))) {
        r.annots = r.annots.filter(keep);
        try { const blob = await buildPdf({ rec: r, annots: r.annots, images: r.images || {}, userRot: r.rot || {} }); r.blob = blob; r.taille = blob.size; } catch (e) { API.toast('PDF non refait : ' + e.message); }
      }
      await API.DB.put('docs', r);
    }
    // PDF ouvert dans un onglet : on le met à jour aussi
    const fix = t => { if (!t || !t.rec || t.rec.id !== l.id) return t; if (!l.pt) { t.rec.liens = r.liens; return t; } t.annots = t.annots.filter(keep); try { const sv = JSON.parse(t.savedJSON); sv.annots = sv.annots.filter(keep); t.savedJSON = JSON.stringify(sv); } catch (e) { } return t; };
    tabs = tabs.map((t, i) => i === cur ? t : fix(t));
    if (cur >= 0 && rec && rec.id === l.id) { const t = fix(stash()); if (l.pt) { annots = t.annots; savedJSON = t.savedJSON; rec.blob = r.blob; redraw(); dirty = snapshot() !== savedJSON; } else rec.liens = r.liens; }
  }
  return { init, open, liensDe, retirerLien };
})();
