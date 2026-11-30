// Test de la recherche sur données réelles (lancé par GitHub Actions)
const fs = require('fs'), vm = require('vm');
const ctx = { fetch, AbortController, URLSearchParams, setTimeout, clearTimeout, console };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(__dirname + '/../data.js', 'utf8') + ';this.Data=Data;', ctx);
const [ligne, pkd, pkf] = [process.argv[2] || '420000', +(process.argv[3] || 76), +(process.argv[4] || 84)];
(async () => {
  const t = Date.now();
  const r = await ctx.Data.searchByPK({ ligne, pkd, pkf, rayon: 300 }, s => console.log('…', s));
  console.log(`Ligne ${r.nomLigne} ; PN SNCF sur la ligne : ${r.pnCount} ; morceaux de tracé : ${r.lines.length} ; ${r.acces.length} accès ; ${(Date.now() - t) / 1000}s`);
  for (const a of r.acces.sort((x, y) => x.pk - y.pk)) console.log(ctx.Data.fmtPK(a.pk).padEnd(9), a.type.padEnd(32), a.nom.slice(0, 40).padEnd(42), a.sources.join('+'), a.lat.toFixed(5) + ',' + a.lon.toFixed(5), a.dVoie + 'm');
  const cible = [48.48795, 1.53725];
  const proche = r.acces.map(a => [ctx.Data.dist(cible, [a.lat, a.lon]), a]).sort((x, y) => x[0] - y[0])[0];
  if (proche) console.log('Plus proche de l\'accès Carto Tchoo :', Math.round(proche[0]) + ' m', proche[1].type, proche[1].nom);
})().catch(e => { console.error('ERREUR', e); process.exit(1); });
