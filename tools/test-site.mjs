// Ouvre le vrai site comme un téléphone et lance une recherche
import { chromium, devices } from 'playwright';
const [ligne, pkd, pkf] = process.argv.slice(2);
const b = await chromium.launch();
const ctx = await b.newContext({ ...devices['Pixel 7'] });
const p = await ctx.newPage();
p.on('console', m => console.log('console:', m.type(), m.text()));
p.on('pageerror', e => console.log('pageerror:', e.message));
p.on('requestfailed', r => console.log('requestfailed:', r.url().slice(0, 120), r.failure()?.errorText));
p.on('response', r => { if (!r.url().includes('tile.') && !r.url().includes('arcgisonline')) console.log('resp', r.status(), r.url().slice(0, 110)); });
await p.goto(process.env.SITE || 'https://mickeulr.github.io/acces-chantier/');
await p.click('#btnNew');
await p.fill('[name=nom]', 'Test'); await p.fill('[name=ligne]', ligne); await p.fill('[name=pkd]', pkd); await p.fill('[name=pkf]', pkf);
await p.click('#formNew button[type=submit]');
await p.waitForTimeout(3000);
console.log('newMsg:', await p.textContent('#newMsg'), '| valid:', await p.$eval('#formNew', f => f.checkValidity()));
await p.waitForFunction(() => /trouvés|impossible/.test(document.querySelector('#chMsg')?.textContent || ''), null, { timeout: 420000 }).catch(() => console.log('TIMEOUT'));
console.log('chMsg:', await p.textContent('#chMsg'));
await p.waitForFunction(()=>!document.querySelector('#meteo').hidden,null,{timeout:60000}).catch(()=>console.log('METEO TIMEOUT')); console.log('METEO:', await p.innerText('#meteo').catch(e=>'ERR '+e.message)); await p.click('#meteo').catch(()=>{}); await p.waitForTimeout(500); console.log('METEO DLG:', (await p.innerText('#dlgMeteo').catch(()=>'')).slice(0,900)); await p.click('#meteoClose').catch(()=>{});
console.log('paths:', await p.$$eval('#map path', e => e.length), 'km:', await p.$$eval('.pk-km', e => e.map(x => x.textContent).join(',')));
console.log('db:', JSON.stringify(await p.evaluate(() => new Promise(r => { const q = indexedDB.open('acces-chantier'); q.onsuccess = () => { const g = q.result.transaction('chantiers').objectStore('chantiers').getAll(); g.onsuccess = () => { const c = g.result[0]; r({ poteaux: (c.poteaux || []).length, voies: (c.voies || []).length, sncf: c.acces.filter(a => a.sources.includes('SNCF')).map(a => a.nom) }); }; }; }))));
console.log('cards:', await p.$$eval('#accesList .card', e => e.length));
if (await p.$('#accesList .card')) { await p.click('#accesList .card'); await p.waitForTimeout(4000); console.log('fiche:', await p.textContent('#dTitle'), '| tuiles satellite chargées:', await p.$$eval('#dMap img.leaflet-tile-loaded', e => e.length)); }
await b.close();
