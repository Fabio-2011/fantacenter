import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'data');
const E = 'https://site.api.espn.com/apis';
const UA = { 'user-agent': 'Mozilla/5.0', accept: 'application/json' };
const out = {};

await mkdir(OUT, { recursive: true });

const tryGet = async (k, url) => {
  try {
    const r = await fetch(url, { headers: UA });
    const t = await r.text();
    out[k] = { status: r.status, nDate: (t.match(/"date"/g) || []).length, inizio: t.slice(0, 300) };
  } catch (e) {
    out[k] = String(e);
  }
};
await tryGet('schedule_lazio', `${E}/site/v2/sports/soccer/ita.1/teams/112/schedule`);
await tryGet('schedule_lazio_fixture', `${E}/site/v2/sports/soccer/ita.1/teams/112/schedule?fixture=true`);
await tryGet('scoreboard_senza_date', `${E}/site/v2/sports/soccer/ita.1/scoreboard`);
await tryGet('scoreboard_mese', `${E}/site/v2/sports/soccer/ita.1/scoreboard?dates=20261101-20261130`);

try {
  const r = await fetch('https://www.fantacalcio.it/api/v1/Excel/prices/21/1', { headers: { 'user-agent': 'Mozilla/5.0' } });
  out.excel = { status: r.status, tipo: r.headers.get('content-type'), byte: (await r.arrayBuffer()).byteLength };
} catch (e) {
  out.excel = String(e);
}

try {
  const h = await (await fetch('https://www.fantacalcio.it/quotazioni-fantacalcio', { headers: { 'user-agent': 'Mozilla/5.0' } })).text();
  const i = h.indexOf('Malen');
  out.htmlMalen = h.slice(Math.max(0, i - 1200), i + 800);
} catch (e) {
  out.htmlMalen = String(e);
}

try {
  const l = JSON.parse(await readFile(path.join(OUT, 'listone.json'), 'utf8'));
  out.listone = { fonte: l.fonte, colonne: l.colonne, prima: l.righe?.[0] };
} catch (e) {
  out.listone = String(e);
}
try {
  const c = JSON.parse(await readFile(path.join(OUT, 'calendario.json'), 'utf8'));
  out.calendario = c.partite?.slice(0, 2);
} catch (e) {
  out.calendario = String(e);
}

await writeFile(path.join(OUT, 'debug.json'), JSON.stringify(out, null, 1));
console.log('debug.json scritto');
