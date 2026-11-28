import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'data');
const E = 'https://site.api.espn.com/apis';
const out = {};
const get = async (k, url) => {
  try {
    const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0', accept: 'application/json' } });
    const t = await r.text();
    out[k] = { status: r.status, text: t };
    return r.ok ? JSON.parse(t) : null;
  } catch (e) {
    out[k] = { errore: String(e) };
    return null;
  }
};

await mkdir(OUT, { recursive: true });

const st = await get('standings', `${E}/v2/sports/soccer/ita.1/standings`);
if (st) {
  const e = st.children?.[0]?.standings?.entries ?? st.standings?.entries ?? [];
  out.standings = { chiavi: Object.keys(st), nEntries: e.length, primo: e[0] ?? null };
}

const sb = await get('scoreboard', `${E}/site/v2/sports/soccer/ita.1/scoreboard?dates=20261101-20261130&limit=500`);
if (sb) {
  const ev = sb.events ?? [];
  out.scoreboard = {
    n: ev.length,
    nomi: ev.slice(0, 6).map((x) => x.name),
    primo: ev[0] ? { date: ev[0].date, status: ev[0].status?.type, venue: ev[0].competitions?.[0]?.venue, squadre: ev[0].competitions?.[0]?.competitors?.map((c) => [c.homeAway, c.team?.displayName, c.score]) } : null,
  };
}

try {
  const l = JSON.parse(await (await import('node:fs/promises')).readFile(path.join(OUT, 'listone.json'), 'utf8'));
  out.listone = { fonte: l.fonte, colonne: l.colonne, prima: l.righe?.[0], seconda: l.righe?.[300] };
} catch (e) {
  out.listone = String(e);
}
try {
  const c = JSON.parse(await (await import('node:fs/promises')).readFile(path.join(OUT, 'calendario.json'), 'utf8'));
  out.calendario = c.partite?.slice(0, 2);
} catch (e) {
  out.calendario = String(e);
}

await writeFile(path.join(OUT, 'debug.json'), JSON.stringify(out, null, 1));
console.log('debug.json scritto');
