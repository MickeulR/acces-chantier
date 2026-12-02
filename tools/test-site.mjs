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
// lecteur PDF intégré
try {
  if (await p.isVisible('#dlg')) await p.click('#dlgForm .ico.close');
  await p.click('#btnDocs'); await p.setInputFiles('#docIn', new URL('./test.pdf', import.meta.url).pathname); await p.waitForTimeout(800);
  await p.click('#docList .doc .btn:not(.danger)');
  await p.waitForFunction(() => document.querySelector('.pv-page canvas') && document.querySelector('.pv-page canvas').width > 10, null, { timeout: 30000 });
  console.log('pdf: pages', await p.textContent('#pvPageNo'));
  const v = await p.locator('#pvView').boundingBox();
  await p.mouse.move(v.x + 60, v.y + 300); await p.mouse.down(); await p.waitForTimeout(700); await p.mouse.up(); await p.click('#pvRadial [data-t=ink]');
  await p.mouse.move(v.x + 100, v.y + 300); await p.mouse.down(); for (let i = 0; i < 15; i++) await p.mouse.move(v.x + 100 + i * 10, v.y + 300 + i * 3); await p.mouse.up();
  await p.click('#pvSave'); await p.click('#pvSaveDlg [data-v=copy]'); await p.waitForTimeout(4000);
  console.log('pdf: enregistré', await p.textContent('#pvTitle'));
} catch (e) { console.log('pdf: ERREUR', e.message.split('\n')[0]); }
await b.close();
