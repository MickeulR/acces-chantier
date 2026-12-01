// Récupère les données publiques brutes (SNCF + OSM) d'une zone pour mise au point hors ligne
const fs = require('fs'), vm = require('vm');
const ctx = { fetch, AbortController, URLSearchParams, setTimeout, clearTimeout, console };
vm.createContext(ctx);
let src = fs.readFileSync(__dirname + '/../data.js', 'utf8');
src = src.replace("async function overpass(q) {", "async function overpass(q) { globalThis.__raw = (globalThis.__raw||[]); const __j = await overpassNet(q); globalThis.__raw.push(__j); return __j; }\n  async function overpassOLD(q) {");
vm.runInContext(src + ';this.Data=Data;', ctx);
const [ligne, pkd, pkf, rayon] = process.argv.slice(2);
(async () => {
  const r = await ctx.Data.searchByPK({ ligne, pkd: +pkd, pkf: +pkf, rayon: +(rayon || 300) }, s => console.log(s));
  fs.writeFileSync('dump.json', JSON.stringify({ result: r, raw: ctx.__raw }));
  console.log('ok', r.acces.length, fs.statSync('dump.json').size);
})().catch(e => { console.error(e); process.exit(1); });
