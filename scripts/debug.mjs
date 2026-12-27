// Diagnostica ruoli: salva in public/data/debug.json come il sito mostra il ruolo dei giocatori.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchText } from './lib/http.mjs';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'data');
const out = {};
const around = (html, needle, before, after) => {
  const i = html.indexOf(needle);
  return i < 0 ? null : html.slice(Math.max(0, i - before), i + after);
};
const uniq = (arr, n) => [...new Set(arr)].slice(0, n);

try {
  const html = await fetchText('https://www.fantacalcio.it/quotazioni-fantacalcio', { retries: 0 });
  out.listone = {
    lunghezza: html.length,
    htmlMalen: around(html, 'Malen', 1500, 1200),
    classiRuolo: uniq([...html.matchAll(/class="([^"]*(?:role|ruolo|pos)[^"]*)"/gi)].map((m) => m[1]), 25),
    attributiRuolo: uniq([...html.matchAll(/\b(data-[a-z-]*(?:role|ruolo|pos)[a-z-]*="[^"]*")/gi)].map((m) => m[1]), 25),
    linkFiltri: uniq([...html.matchAll(/href="([^"]*(?:ruolo|role|quotazioni)[^"]*)"/gi)].map((m) => m[1]), 40),
    linkExcel: uniq([...html.matchAll(/href="([^"]*Excel[^"]*)"/gi)].map((m) => m[1]), 10),
  };
} catch (e) {
  out.listone = { errore: e.message };
}

try {
  const html = await fetchText('https://www.fantacalcio.it/serie-a/squadre/roma/malen/5585', { retries: 0 });
  const ctx = [];
  for (const m of html.matchAll(/(Portiere|Difensore|Centrocampista|Attaccante|Ruolo|ruolo|Mantra)/g)) {
    ctx.push(html.slice(Math.max(0, m.index - 120), m.index + 160).replace(/\s+/g, ' '));
    if (ctx.length >= 8) break;
  }
  out.giocatore = { contesti: ctx };
} catch (e) {
  out.giocatore = { errore: e.message };
}

try {
  const r = await fetch('https://www.fantacalcio.it/api/v1/Excel/prices/21/1', {
    headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36', referer: 'https://www.fantacalcio.it/quotazioni-fantacalcio' },
  });
  out.excel = { status: r.status, auth: r.headers.get('www-authenticate'), tipo: r.headers.get('content-type'), corpo: (await r.text()).slice(0, 300) };
} catch (e) {
  out.excel = { errore: e.message };
}

try {
  await mkdir(OUT, { recursive: true });
  await writeFile(path.join(OUT, 'debug.json'), JSON.stringify(out, null, 1));
  console.log('debug.json scritto');
} catch (e) {
  console.error(e.message);
}
