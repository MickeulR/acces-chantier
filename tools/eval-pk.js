// Compare la précision des PK : méthode actuelle (tracé SNCF recalé sur les PN) vs repères hectométriques
const fs = require('fs'), vm = require('vm');
const ctx = { fetch, AbortController, URLSearchParams, setTimeout, clearTimeout, console }; vm.createContext(ctx);
let src = fs.readFileSync(__dirname + '/../data.js', 'utf8');
src = src.replace('return { parsePK,', 'return { getLine, getPN, sncfRecords, readPoint, projSeg, parsePK,');
vm.runInContext(src + ';this.Data=Data;', ctx); const D = ctx.Data;
const ligne = process.argv[2] || '420000';
const H = JSON.parse(fs.readFileSync(`data/pk/${ligne}.json`));
function pkHecto(p) { let best = { d: Infinity }; for (let i = 1; i < H.length; i++) { if (H[i][0] - H[i - 1][0] > 0.5) continue; const r = D.projSeg(p, [H[i - 1][1], H[i - 1][2]], [H[i][1], H[i][2]]); if (r.d < best.d) best = { d: r.d, pk: H[i - 1][0] + (H[i][0] - H[i - 1][0]) * r.t }; } return best; }
(async () => {
  const [line, pns] = await Promise.all([D.getLine(ligne), D.getPN(ligne)]);
  const ponts = (await D.sncfRecords('liste-des-ponts-route', ligne)).map(r => { const p = D.readPoint(r); return p ? { lat: p[0], lon: p[1], pk: D.parsePK(r.pk), nom: 'pont ' + (r.libelle || '') } : null; }).filter(x => x && isFinite(x.pk));
  const res = { actuel: [], hecto: [] };
  const pts = pns.filter(p => isFinite(p.pk)).map(p => ({ ...p, nom: 'PN ' + p.num })).concat(ponts);
  for (const p of pts) {
    const autres = pns.filter(q => q !== p);
    const c = D.corridor(line, autres, p.pk - 3, p.pk + 3);
    const n = c.length ? D.nearestOnLines([p.lat, p.lon], c) : { pk: NaN, d: NaN };
    const h = pkHecto([p.lat, p.lon]);
    const ea = Math.abs(n.pk - p.pk) * 1000, eh = Math.abs(h.pk - p.pk) * 1000;
    if (isFinite(ea)) res.actuel.push(ea); if (isFinite(eh) && h.d < 200) res.hecto.push(eh);
    if (p.pk > 60 && p.pk < 95) console.log(p.nom.padEnd(40), 'PK', p.pk.toFixed(3), '| actuel', isFinite(ea) ? Math.round(ea) + ' m' : '-', '| hecto', isFinite(eh) ? Math.round(eh) + ' m (à ' + Math.round(h.d) + ' m)' : '-');
  }
  const st = a => { a = a.slice().sort((x, y) => x - y); return `n=${a.length} médiane ${Math.round(a[a.length >> 1])} m, 90% < ${Math.round(a[Math.floor(a.length * .9)])} m, max ${Math.round(a[a.length - 1])} m`; };
  console.log('ACTUEL :', st(res.actuel)); console.log('HECTO  :', st(res.hecto));
})();
