/* Données : SNCF Réseau Open Data + OpenStreetMap (Overpass) + calculs géographiques.
   Tout tourne dans le téléphone, aucun serveur à nous. */
'use strict';
const Data = (() => {
  const SNCF = 'https://ressources.data.sncf.com/api/explore/v2.1/catalog/datasets/';
  const LINE_DATASETS = ['formes-des-lignes-du-rfn', 'lignes-par-type', 'lignes-par-statut'];
  const PN_DATASET = 'liste-des-passages-a-niveau';
  const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];

  /* ---------- PK ---------- */
  // "75+200" -> 75.2 ; "075,2" -> 75.2 ; 75.2 -> 75.2
  function parsePK(v) {
    if (v === null || v === undefined || v === '') return NaN;
    if (typeof v === 'number') return v;
    let s = String(v).trim().replace(/\s/g, '');
    const m = s.match(/^(-?)(\d+)\+(\d+)$/);
    if (m) return (m[1] ? -1 : 1) * (parseInt(m[2], 10) + parseInt(m[3].padEnd(3, '0').slice(0, 3), 10) / 1000);
    return parseFloat(s.replace(',', '.'));
  }
  function fmtPK(pk) {
    if (!isFinite(pk)) return '—';
    const neg = pk < 0; pk = Math.abs(pk);
    let km = Math.floor(pk), m = Math.round((pk - km) * 1000);
    if (m === 1000) { km++; m = 0; }
    return (neg ? '-' : '') + km + '+' + String(m).padStart(3, '0');
  }

  /* ---------- Géométrie ---------- */
  const R = 6371000, rad = Math.PI / 180;
  function dist(a, b) { // a,b = [lat,lon]
    const dLat = (b[0] - a[0]) * rad, dLon = (b[1] - a[1]) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  // projection d'un point p sur le segment ab (approx. plane locale) -> {t, d}
  function projSeg(p, a, b) {
    const k = Math.cos(p[0] * rad);
    const ax = a[1] * k, ay = a[0], bx = b[1] * k, by = b[0], px = p[1] * k, py = p[0];
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    let t = L2 ? ((px - ax) * dx + (py - ay) * dy) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    const q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    return { t, d: dist(p, q) };
  }
  // ligne = [[lat,lon,pk],...] -> point le plus proche {d, pk}
  function nearestOnLine(p, line) {
    let best = { d: Infinity, pk: NaN, m: NaN };
    for (let i = 0; i < line.length - 1; i++) {
      const r = projSeg(p, line[i], line[i + 1]);
      if (r.d < best.d) best = { d: r.d, pk: line[i][2] + (line[i + 1][2] - line[i][2]) * r.t, i, t: r.t };
    }
    if (line.length === 1) best = { d: dist(p, line[0]), pk: line[0][2] };
    return best;
  }
  function nearestOnLines(p, lines) {
    let best = { d: Infinity, pk: NaN };
    for (const l of lines) { const r = nearestOnLine(p, l); if (r.d < best.d) best = r; }
    return best;
  }

  /* ---------- Réseau ---------- */
  async function getJSON(url, opts = {}, timeoutMs = 60000) {
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetch(url, { ...opts, signal: ctl.signal });
      if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
      return await r.json();
    } finally { clearTimeout(tm); }
  }

  // Récupère tous les enregistrements SNCF d'une ligne (essaie champ texte puis numérique)
  async function sncfRecords(ds, ligne) {
    const wheres = [`code_ligne="${ligne}"`, `code_ligne=${ligne}`, `code_ligne=${parseInt(ligne, 10)}`];
    let lastErr;
    for (const w of wheres) {
      try {
        let all = [], offset = 0;
        while (offset < 2000) {
          const j = await getJSON(`${SNCF}${ds}/records?where=${encodeURIComponent(w)}&limit=100&offset=${offset}`);
          all = all.concat(j.results || []);
          if (!j.results || j.results.length < 100) break;
          offset += 100;
        }
        if (all.length) return all;
      } catch (e) { lastErr = e; }
    }
    if (lastErr && lastErr.status !== 400) throw lastErr;
    return [];
  }

  // Lecture souple des champs (les noms exacts varient selon les jeux de données)
  function findKey(r, re) { return Object.keys(r).find(k => re.test(k)); }
  function readGeom(r) {
    for (const k of Object.keys(r)) {
      let g = r[k];
      if (g && typeof g === 'object' && g.type === 'Feature') g = g.geometry;
      if (g && typeof g === 'object' && (g.type === 'LineString' || g.type === 'MultiLineString')) {
        const parts = g.type === 'LineString' ? [g.coordinates] : g.coordinates;
        return parts.map(p => p.map(c => [c[1], c[0]]));
      }
    }
    return null;
  }
  function readPoint(r) {
    for (const k of ['c_geo', 'geo_point_2d']) if (r[k] && isFinite(r[k].lat) && isFinite(r[k].lon)) return [+r[k].lat, +r[k].lon];
    for (const k of Object.keys(r)) {
      const g = r[k];
      if (g && typeof g === 'object' && isFinite(g.lat) && isFinite(g.lon)) return [+g.lat, +g.lon];
      if (g && typeof g === 'object' && g.type === 'Feature' && g.geometry?.type === 'Point') return [g.geometry.coordinates[1], g.geometry.coordinates[0]];
      if (g && typeof g === 'object' && g.type === 'Point') return [g.coordinates[1], g.coordinates[0]];
    }
    const la = findKey(r, /^(y_wgs84|lat|latitude)$/i), lo = findKey(r, /^(x_wgs84|lon|lng|longitude)$/i);
    if (la && lo && isFinite(r[la]) && isFinite(r[lo])) return [+r[la], +r[lo]];
    return null;
  }

  async function getLine(ligne) {
    let recs = [], used = null, errs = [];
    for (const ds of LINE_DATASETS) {
      try { recs = await sncfRecords(ds, ligne); } catch (e) { errs.push(ds + ' : ' + e.message); continue; }
      if (recs.length) { used = ds; break; }
    }
    if (!recs.length) {
      if (errs.length === LINE_DATASETS.length) throw new Error('Impossible de joindre SNCF Open Data (' + errs.join(' ; ') + ').');
      throw new Error('Ligne ' + ligne + ' introuvable dans SNCF Open Data. Vérifie le code ligne (6 chiffres).');
    }
    const troncons = [];
    for (const r of recs) {
      const parts = readGeom(r); if (!parts) continue;
      const kd = findKey(r, /^pk_?d(eb(ut)?)?(_r)?$/i), kf = findKey(r, /^pk_?f(in)?(_r)?$/i);
      const pkd = parsePK(r[kd]), pkf = parsePK(r[kf]);
      if (!isFinite(pkd) || !isFinite(pkf)) continue;
      troncons.push({ coords: [].concat(...parts), pkd, pkf, nom: r.lib_ligne && !/^\d+$/.test(r.lib_ligne) ? r.lib_ligne : '' });
    }
    if (!troncons.length) throw new Error('Tracé de la ligne trouvé (' + used + ') mais sans PK exploitables.');
    return { troncons, nom: troncons[0].nom, source: used };
  }

  /* Toutes les voies de la ligne (fichier des voies SNCF), gardées autour de la zone, avec PK estimé */
  async function getVoies(ligne, ref, lo, hi) {
    const recs = await sncfRecords('fichier-de-formes-des-voies-du-reseau-ferre-national', ligne);
    const all = ref.flat(); if (!all.length) return [];
    const pad = 0.01, S = Math.min(...all.map(p => p[0])) - pad, N = Math.max(...all.map(p => p[0])) + pad, W = Math.min(...all.map(p => p[1])) - pad, E = Math.max(...all.map(p => p[1])) + pad;
    const out = [];
    for (const r of recs) {
      const parts = readGeom(r); if (!parts) continue;
      for (const part of parts) {
        let cur = [];
        for (const p of part) {
          let keep = false, pk = NaN;
          if (p[0] >= S && p[0] <= N && p[1] >= W && p[1] <= E) { const n = nearestOnLines(p, ref); if (n.d < 150 && n.pk >= lo && n.pk <= hi) { keep = true; pk = n.pk; } }
          if (keep) cur.push([+p[0].toFixed(5), +p[1].toFixed(5), +pk.toFixed(4)]);
          else if (cur.length) { if (cur.length > 1) out.push({ nom: r.nom_voie || '', type: r.type_voie || '', pts: cur }); cur = []; }
        }
        if (cur.length > 1) out.push({ nom: r.nom_voie || '', type: r.type_voie || '', pts: cur });
      }
    }
    return out;
  }

  async function getPN(ligne) {
    try {
      const recs = await sncfRecords(PN_DATASET, ligne);
      return recs.map(r => {
        const p = readPoint(r); const kp = findKey(r, /^pk$/i) || findKey(r, /^pk/i);
        const lib = r.libelle || r.lib_pn || r.mnemo || r.nom || '';
        const num = r.num_pn || r.numero || r.code_pn || r.id_pn || '';
        return p ? { lat: p[0], lon: p[1], pk: parsePK(r[kp]), nom: lib, num: String(num || ''), type: r.type || r.type_pn || r.categorie || '' } : null;
      }).filter(Boolean);
    } catch (e) { return []; }
  }

  /* Calcule le tracé entre PK a et b, recalé sur les PN (PK officiels) */
  function corridor(line, pns, a, b) {
    if (a > b) [a, b] = [b, a];
    const out = [];
    for (const tr of line.troncons) {
      const c = tr.coords; if (c.length < 2) continue;
      const m = [0]; for (let i = 1; i < c.length; i++) m.push(m[i - 1] + dist(c[i - 1], c[i]));
      const L = m[m.length - 1]; if (!L) continue;
      const lo = Math.min(tr.pkd, tr.pkf), hi = Math.max(tr.pkd, tr.pkf);
      if (hi < a || lo > b) continue;
      // repères PN situés sur ce tronçon
      const anchors = [];
      for (const pn of pns) {
        if (!isFinite(pn.pk) || pn.pk < lo - 0.05 || pn.pk > hi + 0.05) continue;
        let best = { d: Infinity };
        for (let i = 0; i < c.length - 1; i++) { const r = projSeg([pn.lat, pn.lon], c[i], c[i + 1]); if (r.d < best.d) best = { d: r.d, m: m[i] + (m[i + 1] - m[i]) * r.t }; }
        if (best.d < 80) anchors.push([best.m, pn.pk]);
      }
      // sens du PK le long du tracé
      let sens = tr.pkf >= tr.pkd ? 1 : -1, start = tr.pkd, end = tr.pkf;
      if (anchors.length >= 2) {
        const n = anchors.length, mm = anchors.reduce((s, x) => s + x[0], 0) / n, pp = anchors.reduce((s, x) => s + x[1], 0) / n;
        const cov = anchors.reduce((s, x) => s + (x[0] - mm) * (x[1] - pp), 0);
        if ((cov < 0) !== (tr.pkf < tr.pkd)) { start = tr.pkf; end = tr.pkd; }
      } else if (anchors.length === 1) {
        const [am, ap] = anchors[0];
        const e1 = Math.abs(tr.pkd + (tr.pkf - tr.pkd) * am / L - ap), e2 = Math.abs(tr.pkf + (tr.pkd - tr.pkf) * am / L - ap);
        if (e2 < e1) { start = tr.pkf; end = tr.pkd; }
      }
      let pts = [[0, start], ...anchors, [L, end]].sort((x, y) => x[0] - y[0]);
      const inc = end >= start;
      pts = pts.filter((p, i, arr) => i === 0 || (inc ? p[1] >= arr[i - 1][1] : p[1] <= arr[i - 1][1]));
      const pkAt = mv => { for (let i = 0; i < pts.length - 1; i++) if (mv <= pts[i + 1][0]) { const s = pts[i + 1][0] - pts[i][0]; return s ? pts[i][1] + (pts[i + 1][1] - pts[i][1]) * (mv - pts[i][0]) / s : pts[i][1]; } return pts[pts.length - 1][1]; };
      const v = c.map((p, i) => [p[0], p[1], pkAt(m[i])]);
      // découpe [a,b]
      let cur = [];
      const inR = pk => pk >= a && pk <= b;
      for (let i = 0; i < v.length; i++) {
        const p = v[i];
        if (i > 0) {
          const q = v[i - 1];
          for (const cut of [a, b]) {
            if ((q[2] - cut) * (p[2] - cut) < 0) {
              const t = (cut - q[2]) / (p[2] - q[2]);
              const x = [q[0] + (p[0] - q[0]) * t, q[1] + (p[1] - q[1]) * t, cut];
              if (cur.length) { cur.push(x); out.push(cur); cur = []; } else cur.push(x);
            }
          }
        }
        if (inR(p[2])) cur.push(p); else if (cur.length) { out.push(cur); cur = []; }
      }
      if (cur.length) out.push(cur);
    }
    return out.filter(l => l.length >= 2);
  }

  // Ré-échantillonne pour une requête Overpass raisonnable

  /* Repères PK tous les 100 m (extras-opendata-sncf-reseau, ODbL) : PK bien plus précis que le tracé seul */
  const PKBASE = (typeof location !== 'undefined' && location.protocol !== 'file:' ? '' : 'https://mickeulr.github.io/acces-chantier/') + 'data/pk/';
  const hectoCache = new Map();
  async function getHecto(ligne) {
    if (hectoCache.has(ligne)) return hectoCache.get(ligne);
    let H = null;
    try { const j = await getJSON(PKBASE + encodeURIComponent(ligne) + '.json', {}, 20000); if (Array.isArray(j) && j.length > 10) H = j; } catch (e) { /* pas de repères pour cette ligne */ }
    hectoCache.set(ligne, H); return H;
  }
  function hectoCorridor(H, a, b) {
    if (a > b) [a, b] = [b, a];
    const out = []; let cur = [];
    const close = () => { if (cur.length >= 2) out.push(cur); cur = []; };
    for (let i = 0; i < H.length; i++) {
      const [pk, lat, lon] = H[i], p = [lat, lon, pk];
      if (i > 0) {
        const [qk, qlat, qlon] = H[i - 1], q = [qlat, qlon, qk];
        if (pk - qk > 0.25 || dist(q, p) > 400) { close(); }
        else for (const cut of [a, b]) if ((qk - cut) * (pk - cut) < 0) {
          const t = (cut - qk) / (pk - qk), x = [qlat + (lat - qlat) * t, qlon + (lon - qlon) * t, cut];
          if (cut === a) { close(); cur.push(x); } else { cur.push(x); close(); }
        }
      }
      if (pk >= a && pk <= b) cur.push(p); else if (cur.length) close();
    }
    close(); return out;
  }

  function sample(lines, maxPts = 250) {
    const total = lines.reduce((s, l) => s + l.length, 0);
    const step = Math.max(1, Math.ceil(total / maxPts));
    return lines.map(l => l.filter((p, i) => i % step === 0 || i === l.length - 1));
  }

  const cache = new Map(); // morceaux déjà reçus : une reprise ne refait pas tout
  async function overpass(q) {
    if (cache.has(q)) return cache.get(q);
    const j = await overpassNet(q); cache.set(q, j); if (cache.size > 60) cache.delete(cache.keys().next().value); return j;
  }
  async function overpassNet(q) {
    let lastErr;
    for (const pass of [0, 1, 2, 3]) {
      for (const url of OVERPASS) {
        try { return await getJSON(url, { method: 'POST', body: new URLSearchParams({ data: q }) }, 50000); }
        catch (e) { lastErr = e; }
      }
      if (pass < 3) await new Promise(r => setTimeout(r, 4000 * (pass + 1))); // serveurs saturés : on patiente puis on retente
    }
    throw new Error('OpenStreetMap (Overpass) ne répond pas : ' + (lastErr ? lastErr.message : '') + '. Réessaie dans quelques minutes.');
  }

  const TYPE_LABEL = t => {
    if (t.railway === 'level_crossing') return 'Passage à niveau';
    if (t.railway === 'crossing') return 'Traversée piétonne';
    if (t.railway === 'hirail_access') return 'Accès rail-route';
    if (t.railway && /access/.test(t.railway)) return 'Accès voie';
    if (t.barrier) return t.access === 'private' || t.access === 'no' ? 'Portail (privé)' : 'Portail';
    return 'Accès';
  };

  const HW = '^(track|service|unclassified|residential|tertiary|secondary|primary|living_street|path|footway|bridleway)$';
  function osmQuery(around, rayon) {
    return `[out:json][timeout:45];
way["railway"~"^(rail|light_rail|narrow_gauge)$"](around:60,${around})->.r;
(
  node["railway"~"^(level_crossing|crossing|hirail_access)$"](around:${rayon},${around});
  node["railway"~"access"](around:${rayon},${around});
  node["barrier"~"^(gate|lift_gate|swing_gate|sliding_gate)$"](around.r:40);
);
out body;
node["power"="catenary_mast"](around.r:12);
out body;
way["highway"~"${HW}"](around.r:40)->.h;
.h out tags geom;
way["highway"~"^(primary|secondary|tertiary|unclassified|residential|living_street|service|track)$"](around.r:250)->.p;
.p out tags geom;
.r out tags geom;`;
  }
  function osmQueryBbox(s, w, n, e) {
    return `[out:json][timeout:90];
way["railway"~"^(rail|light_rail|narrow_gauge)$"](${s},${w},${n},${e})->.r;
(
  node["railway"~"^(level_crossing|crossing|hirail_access)$"](${s},${w},${n},${e});
  node["railway"~"access"](${s},${w},${n},${e});
  node["barrier"~"^(gate|lift_gate|swing_gate|sliding_gate)$"](around.r:40);
);
out body;
way["highway"~"${HW}"](around.r:40)->.h;
.h out tags geom;
way["highway"~"^(primary|secondary|tertiary|unclassified|residential|living_street|service|track)$"](around.r:250)->.p;
.p out tags geom;
.r out tags geom;`;
  }


  /* Routes et chemins qui croisent la voie sans passage à niveau (ponts) ou qui arrivent à la voie */
  function segInter(a, b, c, d) { // intersection planaire de [a,b] et [c,d] (lat,lon)
    const k = Math.cos(a[0] * rad);
    const x1 = a[1] * k, y1 = a[0], x2 = b[1] * k, y2 = b[0], x3 = c[1] * k, y3 = c[0], x4 = d[1] * k, y4 = d[0];
    const den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4); if (!den) return null;
    const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / den, u = -((x1 - x2) * (y1 - y3) - (y1 - y2) * (x1 - x3)) / den;
    return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] : null;
  }
  const bboxOf = pts => { let s = 90, n = -90, w = 180, e = -180; for (const p of pts) { s = Math.min(s, p[0]); n = Math.max(n, p[0]); w = Math.min(w, p[1]); e = Math.max(e, p[1]); } return [s - 3e-4, w - 3e-4, n + 3e-4, e + 3e-4]; };
  const bbHit = (A, B) => !(A[2] < B[0] || B[2] < A[0] || A[3] < B[1] || B[3] < A[1]);
  function roadsToAcces(elements, existing) {
    const rails = elements.filter(e => e.type === 'way' && e.geometry && e.tags && e.tags.railway).map(e => { const g = e.geometry.map(p => [p.lat, p.lon]); return { g, bb: bboxOf(g), bridge: e.tags.bridge && e.tags.bridge !== 'no', tunnel: e.tags.tunnel && e.tags.tunnel !== 'no' }; });
    const out = [];
    const taken = p => existing.concat(out).some(f => dist([f.lat, f.lon], p) < 35);
    for (const h of elements.filter(e => e.type === 'way' && e.geometry && e.tags && e.tags.highway)) {
      const g = h.geometry.map(p => [p.lat, p.lon]), bb = bboxOf(g), t = h.tags;
      const nom = t.name || t.ref || '';
      let crossed = false;
      for (const r of rails) {
        if (!bbHit(bb, r.bb)) continue;
        for (let i = 0; i < g.length - 1 && !crossed; i++) for (let j = 0; j < r.g.length - 1; j++) {
          const x = segInter(g[i], g[i + 1], r.g[j], r.g[j + 1]);
          if (!x) continue;
          crossed = true;
          if (taken(x)) break; // déjà un PN / accès à cet endroit
          const sous = (t.tunnel && t.tunnel !== 'no') || r.bridge || (+t.layer < 0);
          const sur = (t.bridge && t.bridge !== 'no') || r.tunnel || (+t.layer > 0);
          const type = sous ? 'Route sous la voie (pont-rail)' : sur ? 'Route sur la voie (pont-route)' : 'Route croisant la voie';
          out.push({ key: 'osmw:' + h.id, lat: x[0], lon: x[1], type, nom: nom ? type.split(' (')[0] + ' — ' + nom : type, detail: t.maxheight ? 'hauteur max ' + t.maxheight + ' m' : '', sources: ['OSM'], statut: 'averifier' });
          break;
        }
        if (crossed) break;
      }
      if (crossed) continue;
      // chemin / route / sentier qui s'approche de la voie : point le plus proche
      let best = { d: Infinity };
      for (const p of g) for (const r of rails) { if (!bbHit(bboxOf([p]), r.bb)) continue; const n = nearestOnLine(p, r.g.map(q => [q[0], q[1], NaN])); if (n.d < best.d) best = { d: n.d, p }; }
      const hw = t.highway;
      let type = null;
      if (/^(track|service)$/.test(hw) && best.d <= 20) type = hw === 'track' ? 'Chemin jusqu\'à la voie' : 'Voie de service jusqu\'à la voie';
      else if (/^(path|footway|bridleway)$/.test(hw) && best.d <= 12) type = 'Sentier jusqu\'à la voie';
      else if (/^(unclassified|residential|tertiary|secondary|primary|living_street)$/.test(hw) && best.d <= 40) type = 'Route longeant la voie';
      if (type && !taken(best.p)) {
        const det = [t.access ? 'accès : ' + t.access : '', t.surface ? 'revêtement : ' + t.surface : '', 'à ' + Math.round(best.d) + ' m du rail'].filter(Boolean).join(' · ');
        out.push({ key: 'osmw:' + h.id, lat: best.p[0], lon: best.p[1], type, nom: nom ? type.replace(/ (jusqu'à|longeant) la voie/, '') + ' — ' + nom : type, detail: det, sources: ['OSM'], statut: 'averifier' });
      }
    }
    return out;
  }

  // fusionne les doublons (un nœud par voie sur une double voie, etc.)
  function dedupe(list) {
    const out = [];
    const score = a => a.sources.length * 10 + (/\d/.test(a.nom) ? 2 : 0) + (a.nom !== a.type ? 1 : 0);
    for (const a of list.slice().sort((x, y) => score(y) - score(x))) {
      const m = out.find(o => o.type === a.type && dist([o.lat, o.lon], [a.lat, a.lon]) < 30);
      if (m) { m.sources = [...new Set([...m.sources, ...a.sources])]; if (!isFinite(m.pkOfficiel) && isFinite(a.pkOfficiel)) m.pkOfficiel = a.pkOfficiel; }
      else out.push(a);
    }
    return out;
  }

  // allège : un sentier / une route longeant la voie à moins de 60 m d'un meilleur accès est retiré
  function thin(list) {
    const pr = t => /Passage à niveau/.test(t) ? 0 : /^Route (sous|sur|croisant)/.test(t) ? 1 : /^Sentier/.test(t) ? 3 : /^Route longeant/.test(t) ? 4 : 2;
    const keep = [];
    for (const a of list.slice().sort((x, y) => pr(x.type) - pr(y.type))) {
      if (pr(a.type) >= 3 && keep.some(k => dist([k.lat, k.lon], [a.lat, a.lon]) < 60)) continue;
      keep.push(a);
    }
    return keep;
  }


  /* Où se garer : point le plus proche sur une route publique (voiture autorisée), distance à pied jusqu'au rail, cap vers la voie */
  const NO = v => v === 'private' || v === 'no' || v === 'agricultural' || v === 'forestry' || v === 'delivery';
  const roadPublic = t => /^(primary|secondary|tertiary|unclassified|residential|living_street|service|track)$/.test(t.highway || '') &&
    !NO(t.access) && !NO(t.motor_vehicle) && !NO(t.motorcar) && !NO(t.vehicle) && !(t.highway === 'service' && /^(driveway|parking_aisle|siding|spur|yard)$/.test(t.service || '')) && t.area !== 'yes';
  function projPt(p, a, b) {
    const k = Math.cos(p[0] * rad), ax = (a[1] - p[1]) * k, ay = a[0] - p[0], bx = (b[1] - p[1]) * k, by = b[0] - p[0];
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
    return [p[0] + ay + t * dy, p[1] + (ax + t * dx) / k];
  }
  const cap = (a, b) => { const k = Math.cos(a[0] * rad); return Math.round((Math.atan2((b[1] - a[1]) * k, b[0] - a[0]) * 180 / Math.PI + 360) % 360); };
  function addRoutes(acces, elements) {
    const seen = new Set(), roads = [], rails = [];
    for (const e of elements) {
      if (e.type !== 'way' || !e.geometry || !e.tags || seen.has(e.id)) continue; seen.add(e.id);
      const g = e.geometry.map(q => [q.lat, q.lon]);
      if (e.tags.railway) rails.push({ g, bb: bboxOf(g) });
      else if (roadPublic(e.tags)) roads.push({ g, bb: bboxOf(g), t: e.tags });
    }
    if (!roads.length) return;
    const M = 300 / 111000;
    for (const f of acces) {
      const p = [f.lat, f.lon], zone = [p[0] - M, p[1] - M * 1.6, p[0] + M, p[1] + M * 1.6];
      let best = { d: Infinity };
      for (const r of roads) {
        if (!bbHit(zone, r.bb)) continue;
        for (let i = 1; i < r.g.length; i++) { const q = projPt(p, r.g[i - 1], r.g[i]), d = dist(p, q); if (d < best.d) best = { d, q, t: r.t }; }
      }
      if (!(best.d <= 300)) continue;
      const nearRail = x => { let r = { d: Infinity }; const z = [x[0] - M, x[1] - M * 1.6, x[0] + M, x[1] + M * 1.6];
        for (const R of rails) { if (!bbHit(z, R.bb)) continue; for (let i = 1; i < R.g.length; i++) { const q = projPt(x, R.g[i - 1], R.g[i]), d = dist(x, q); if (d < r.d) r = { d, q }; } } return r; };
      const surRoute = best.d <= 8, rail = nearRail(surRoute ? best.q : p);
      const vers = surRoute ? (isFinite(rail.d) ? rail.q : p) : p;
      const aPied = Math.round((surRoute ? 0 : best.d) + (isFinite(rail.d) ? rail.d : 0));
      const t = best.t, typeR = { primary: 'route nationale', secondary: 'départementale', tertiary: 'départementale', unclassified: 'petite route', residential: 'rue', living_street: 'rue', service: 'voie de desserte', track: 'chemin carrossable' }[t.highway] || 'route';
      f.route = { lat: +best.q[0].toFixed(6), lon: +best.q[1].toFixed(6), nom: t.name || t.ref || '', type: typeR, aPied, cap: dist(best.q, vers) < 2 ? null : cap(best.q, vers) };
    }
  }

  function osmToAcces(el) {
    const t = el.tags || {};
    const type = TYPE_LABEL(t);
    const nom = t.name || (t.ref ? type + ' ' + t.ref : '') || type;
    const det = [];
    if (t['crossing:barrier']) det.push('barrières : ' + t['crossing:barrier']);
    if (t.access) det.push('accès : ' + t.access);
    if (t.operator) det.push(t.operator);
    return { key: 'osm:' + el.id, lat: el.lat, lon: el.lon, type, nom, detail: det.join(' · '), sources: ['OSM'], statut: 'averifier' };
  }

  /* Recherche par ligne + PK */
  async function searchByPK({ ligne, pkd, pkf, rayon }, onStep = () => {}, stillWanted = () => true) {
    onStep('Lecture du tracé de la ligne (SNCF Open Data)…');
    const [line, pns, H] = await Promise.all([getLine(ligne), getPN(ligne), getHecto(ligne)]);
    const a = Math.min(pkd, pkf), b = Math.max(pkd, pkf);
    let lines = H ? hectoCorridor(H, a, b) : [];
    const hecto = lines.length > 0;
    if (!hecto) lines = corridor(line, pns, a, b);
    if (!lines.length) {
      const lo = Math.min(...line.troncons.map(t => Math.min(t.pkd, t.pkf))), hi = Math.max(...line.troncons.map(t => Math.max(t.pkd, t.pkf)));
      throw new Error(`Les PK ${fmtPK(a)} à ${fmtPK(b)} ne sont pas sur la ligne ${ligne} (PK connus : ${fmtPK(lo)} à ${fmtPK(hi)}).`);
    }
    const ctx = sample(hecto ? hectoCorridor(H, a - 15, b + 15) : corridor(line, pns, a - 15, b + 15), 800);
    const voiesP = getVoies(ligne, ctx.concat(lines), a - 3, b + 3).catch(() => []);
    const pontsP = sncfRecords('liste-des-ponts-route', ligne).then(rs => rs.map(r => { const p = readPoint(r); return p ? { lat: p[0], lon: p[1], pk: parsePK(r.pk), nom: r.libelle || '', obstacle: r.obstacle || '' } : null; }).filter(Boolean)).catch(() => []);
    onStep('Recherche des accès dans OpenStreetMap…');
    // découpage en tronçons d'environ 3 km : requêtes légères, serveurs moins saturés
    const chunks = [];
    for (const l of lines) {
      let cur = [l[0]], len = 0;
      for (let i = 1; i < l.length; i++) {
        len += dist(l[i - 1], l[i]); cur.push(l[i]);
        if (len >= 3000) { chunks.push(cur); cur = [l[i]]; len = 0; }
      }
      if (cur.length >= 2) chunks.push(cur);
    }
    let osm = [];
    for (let k = 0; k < chunks.length; k++) {
      if (!stillWanted()) throw Object.assign(new Error('annulée'), { cancelled: true });
      onStep(`Recherche des accès dans OpenStreetMap… (${k + 1}/${chunks.length})`);
      const part = sample([chunks[k]], 60)[0];
      const ar = part.map(p => p[0].toFixed(6) + ',' + p[1].toFixed(6)).join(',');
      const j = await overpass(osmQuery(ar, rayon));
      osm = osm.concat(j.elements);
    }
    const found = [];
    const seen = new Set();
    const poteaux = [], seenP = new Set();
    for (const el of osm) {
      if (el.type !== 'node' || seen.has(el.id)) continue;
      if (el.tags && el.tags.power === 'catenary_mast') { if (!seenP.has(el.id)) { seenP.add(el.id); poteaux.push([+el.lat.toFixed(6), +el.lon.toFixed(6), el.tags.ref || '']); } continue; }
      seen.add(el.id); found.push(osmToAcces(el));
    }
    // PN SNCF : vérification / complément
    for (const pn of pns) {
      if (!isFinite(pn.pk) || pn.pk < a - 0.02 || pn.pk > b + 0.02) continue;
      const near = found.find(f => f.type === 'Passage à niveau' && dist([f.lat, f.lon], [pn.lat, pn.lon]) < 60);
      const label = pn.num ? 'PN ' + pn.num : (pn.nom || 'Passage à niveau');
      if (near) {
        near.sources.push('SNCF'); near.pkOfficiel = pn.pk;
        if (near.nom === 'Passage à niveau' || /^Passage à niveau/.test(near.nom)) near.nom = label;
        if (pn.type) near.detail = [near.detail, pn.type].filter(Boolean).join(' · ');
      } else {
        found.push({ key: 'sncfpn:' + (pn.num || pn.pk), lat: pn.lat, lon: pn.lon, type: 'Passage à niveau', nom: label, detail: pn.type || '', sources: ['SNCF'], statut: 'averifier', pkOfficiel: pn.pk });
      }
    }
    for (const f of roadsToAcces(osm, found)) if (!found.some(x => x.key === f.key)) found.push(f);
    // ponts-route officiels SNCF : vérification / complément
    const ponts = await pontsP;
    for (const pr of ponts) {
      if (!isFinite(pr.pk) || pr.pk < a - 0.02 || pr.pk > b + 0.02) continue;
      const near = found.filter(f => /^Route (sur|croisant)/.test(f.type)).map(f => [dist([f.lat, f.lon], [pr.lat, pr.lon]), f]).sort((x, y) => x[0] - y[0])[0];
      const label = 'Pont-route' + (pr.nom ? ' ' + pr.nom : '') + (pr.obstacle ? ' (' + pr.obstacle + ')' : '');
      if (near && near[0] < 120) { const f = near[1]; f.sources.push('SNCF'); f.pkOfficiel = pr.pk; f.nom = label; f.type = 'Route sur la voie (pont-route)'; }
      else found.push({ key: 'sncfpr:' + pr.pk, lat: pr.lat, lon: pr.lon, type: 'Route sur la voie (pont-route)', nom: label, detail: 'pont-route SNCF', sources: ['SNCF'], statut: 'averifier', pkOfficiel: pr.pk });
    }
    const uniq = thin(dedupe(found));
    found.length = 0; found.push(...uniq);
    const nomOSM = (osm.find(e => e.tags && e.tags.railway && e.tags.name && e.tags.ref === String(ligne)) || osm.find(e => e.tags && e.tags.railway === 'rail' && e.tags.name) || {}).tags?.name;
    for (const f of found) { const r = nearestOnLines([f.lat, f.lon], lines); f.pk = isFinite(f.pkOfficiel) ? f.pkOfficiel : r.pk; f.dVoie = Math.round(r.d); }
    addRoutes(found, osm);
    // tracé de la ligne autour du chantier (15 km de chaque côté), allégé
    const contexte = ctx.map(l => l.map(p => [+p[0].toFixed(5), +p[1].toFixed(5), +p[2].toFixed(4)]));
    // voies dessinées : celles d'OpenStreetMap (superposées au fond de carte), sinon fichier SNCF
    const refL = ctx.concat(lines), seenW = new Set(), voiesOSM = [];
    for (const e of osm) {
      if (e.type !== 'way' || !e.geometry || !e.tags || !e.tags.railway || seenW.has(e.id)) continue;
      seenW.add(e.id);
      const t = e.tags; if (t.ref && t.ref !== String(ligne) && !(t['ref:FR:SNCF_Reseau'] || '').startsWith(String(ligne))) continue;
      const pts = e.geometry.map(g => { const n = nearestOnLines([g.lat, g.lon], refL); return [+g.lat.toFixed(6), +g.lon.toFixed(6), +n.pk.toFixed(4)]; }).filter(p => isFinite(p[2]));
      if (pts.length > 1) voiesOSM.push({ nom: (t['ref:FR:SNCF_Reseau'] || '').split(',')[2] || '', type: t.service || 'voie', pts });
    }
    const voies = voiesOSM.length ? voiesOSM : await voiesP;
    return { acces: found.filter(f => f.dVoie <= rayon + 50), lines: lines.map(l => l.map(p => [p[0], p[1], p[2]])), contexte, voies, poteaux, nomLigne: nomOSM || line.nom, pnCount: pns.length, hecto };
  }

  /* Recherche de secours : zone dessinée sur la carte (2 points) */
  async function searchByBox(p1, p2, marge = 300) {
    const dLat = marge / 111000, dLon = marge / (111000 * Math.cos(p1[0] * rad));
    const s = Math.min(p1[0], p2[0]) - dLat, n = Math.max(p1[0], p2[0]) + dLat, w = Math.min(p1[1], p2[1]) - dLon, e = Math.max(p1[1], p2[1]) + dLon;
    const j = await overpass(osmQueryBbox(s.toFixed(6), w.toFixed(6), n.toFixed(6), e.toFixed(6)));
    const ways = j.elements.filter(x => x.type === 'way' && x.geometry && x.tags && x.tags.railway).map(x => x.geometry.map(g => [g.lat, g.lon, NaN]));
    const acces = j.elements.filter(x => x.type === 'node').map(osmToAcces);
    acces.push(...roadsToAcces(j.elements, acces));
    addRoutes(acces, j.elements);
    for (const f of acces) { f.pk = NaN; f.dDep = Math.round(dist(p1, [f.lat, f.lon])); }
    acces.sort((x, y) => x.dDep - y.dDep);
    return { acces, lines: ways };
  }

  /* Liens */
  const links = (lat, lon, heading) => ({
    view: `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`,
    go: `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}&travelmode=driving`,
    waze: `https://waze.com/ul?ll=${lat},${lon}&navigate=yes`,
    imajnet: `https://gecko.imajnet.net/#loc=${lat},${lon};map=OSM;zoom=18;`,
    streetview: `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lon}` + (heading != null ? `&heading=${heading}&pitch=0&fov=80` : '')
  });

  return { parsePK, fmtPK, dist, nearestOnLines, getJSON, searchByPK, searchByBox, links, corridor, _readGeom: readGeom, _readPoint: readPoint };
})();
