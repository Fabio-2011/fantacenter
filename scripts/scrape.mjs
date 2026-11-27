// Scraper giornaliero di fantacalcio.it -> public/data/*.json
// Uso: node scripts/scrape.mjs
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchBuffer, fetchText, sleep } from './lib/http.mjs';
import {
  PRICE_COLS,
  STATS_COLS,
  detectSeasonFromQuotazioni,
  parseCalendarioGiornata,
  parseExcelTable,
  parseFormazioni,
  parseHtmlPlayerTable,
  slugify,
} from './lib/parse.mjs';
import { buildRoleMap, calcolaClassifica, fetchClassificaEspn } from './lib/extra.mjs';

const BASE = 'https://www.fantacalcio.it';
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'data');
const GIORNATE = Number(process.env.GIORNATE || 38);
const DELAY_MS = Number(process.env.DELAY_MS || 600);

const errors = [];
const log = (...a) => console.log(...a);

async function save(name, data, { pretty = true } = {}) {
  await writeFile(path.join(OUT, name), JSON.stringify(data, null, pretty ? 1 : 0));
}

async function readOld(name) {
  try {
    return JSON.parse(await readFile(path.join(OUT, name), 'utf8'));
  } catch {
    return null;
  }
}

// Esegue un passo; se fallisce registra l'errore e lascia intatto il vecchio file.
async function step(label, fn) {
  try {
    const res = await fn();
    log(`OK   ${label}`);
    return res;
  } catch (e) {
    errors.push(`${label}: ${e.message}`);
    console.error(`FAIL ${label}: ${e.message}`);
    return null;
  }
}

// ------------------------------------------------------------------ listone/statistiche
async function loadTable(kind, pageUrl, excelPath, cols, season) {
  // 1) Excel ufficiale (più pulito); 2) fallback: tabella HTML della pagina
  try {
    const buf = await fetchBuffer(`${BASE}${excelPath}`);
    const t = parseExcelTable(buf);
    if (t.righe.length < 100) throw new Error(`Excel con solo ${t.righe.length} righe`);
    return { ...t, fonte: 'excel' };
  } catch (e) {
    log(`  ${kind}: Excel non disponibile (${e.message}), uso la tabella HTML`);
    const html = await fetchText(pageUrl);
    const t = parseHtmlPlayerTable(html, cols);
    if (t.righe.length < 100) throw new Error(`Tabella HTML con solo ${t.righe.length} righe`);
    return { ...t, fonte: 'html' };
  }
}

function rowId(r) {
  const id = r.id ?? r.Id;
  return id != null && id !== '' ? Number(id) : null;
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const now = new Date();

  // --- stagione
  let season = { id: Number(process.env.SEASON_ID) || 21, modalita: 1, label: null };
  await step('stagione', async () => {
    const html = await fetchText(`${BASE}/quotazioni-fantacalcio`);
    const s = detectSeasonFromQuotazioni(html);
    if (s.id) season = s;
    else season.label = s.label;
  });
  log(`Stagione id=${season.id} (${season.label ?? '?'})`);

  // --- listone (quotazioni + FVM)
  const listone = await step('listone', () =>
    loadTable('listone', `${BASE}/quotazioni-fantacalcio`, `/api/v1/Excel/prices/${season.id}/${season.modalita}`, PRICE_COLS, season),
  );
  if (listone) await save('listone.json', { aggiornato: now.toISOString(), ...listone });
  await sleep(DELAY_MS);

  // --- statistiche giocatori
  const stats = await step('statistiche', () =>
    loadTable('statistiche', `${BASE}/statistiche-serie-a`, `/api/v1/Excel/stats/${season.id}/${season.modalita}`, STATS_COLS, season),
  );
  if (stats) await save('statistiche.json', { aggiornato: now.toISOString(), ...stats });
  await sleep(DELAY_MS);

  // --- calendario completo
  const partite = [];
  for (let g = 1; g <= GIORNATE; g++) {
    const res = await step(`calendario giornata ${g}`, async () => {
      const html = await fetchText(`${BASE}/serie-a/calendario/${g}`);
      const list = parseCalendarioGiornata(html, g, now);
      if (list.length === 0) throw new Error('nessuna partita trovata');
      return list;
    });
    if (res) partite.push(...res);
    await sleep(DELAY_MS);
  }
  if (partite.length >= GIORNATE * 8) {
    await save('calendario.json', {
      aggiornato: now.toISOString(),
      stagione: partite[0]?.stagione ?? null,
      totale: partite.length,
      partite,
    });
  } else {
    errors.push(`calendario: solo ${partite.length} partite trovate, file non sovrascritto`);
  }

  // --- classifica (ESPN, con calcolo di riserva dal calendario)
  await step('classifica', async () => {
    const known = [...new Set(partite.flatMap((p) => [p.casaSlug, p.trasfertaSlug]).filter(Boolean))];
    let rows;
    let fonte = 'espn';
    try {
      rows = await fetchClassificaEspn(known);
      if (rows.length !== 20) throw new Error(`attese 20 squadre, trovate ${rows.length}`);
    } catch (e) {
      log(`  classifica: ESPN non disponibile (${e.message}), la calcolo dal calendario`);
      rows = calcolaClassifica(partite);
      fonte = 'calcolata';
      if (rows.length !== 20) throw new Error(`classifica calcolata con ${rows.length} squadre`);
    }
    await save('classifica.json', { aggiornato: now.toISOString(), fonte, squadre: rows });
  });
  await sleep(DELAY_MS);

  // --- probabili formazioni, ballottaggi, squalificati, infortunati, in dubbio
  const matches = await step('probabili formazioni', async () => {
    const html = await fetchText(`${BASE}/probabili-formazioni-serie-a`);
    const list = parseFormazioni(html);
    if (list.length === 0) throw new Error('nessuna partita con formazioni trovata');
    return list;
  });

  const probabilita = new Map(); // id giocatore -> {…}
  const indisponibili = [];
  if (matches) {
    // ruoli (Classic e Mantra) presi dal listone
    const roleSrc = listone ?? (await readOld('listone.json'));
    const roleById = buildRoleMap(roleSrc?.righe ?? []);
    const addRole = (p) => Object.assign(p, roleById.get(p.id) ?? { ruolo: null, ruoloMantra: null });
    for (const m of matches) {
      for (const f of m.formazioni) [...f.titolari, ...f.panchina].forEach(addRole);
      for (const b of m.ballottaggi) b.giocatori.forEach(addRole);
      for (const campo of ['squalificati', 'diffidati', 'infortunati', 'inDubbio']) m[campo].forEach(addRole);
    }

    await save('formazioni.json', {
      aggiornato: now.toISOString(),
      giornata: matches[0]?.giornata ?? null,
      partite: matches,
    });

    for (const m of matches) {
      for (const f of m.formazioni) {
        for (const [ruolo, arr] of [['titolare', f.titolari], ['panchina', f.panchina]]) {
          for (const p of arr) {
            probabilita.set(p.id, {
              matchId: m.matchId,
              giornata: m.giornata,
              squadraSlug: p.squadraSlug,
              ruolo,
              percentualeTitolare: p.pct,
              modulo: f.modulo,
            });
          }
        }
      }
      for (const b of m.ballottaggi) {
        for (const p of b.giocatori) {
          const cur = probabilita.get(p.id) || { matchId: m.matchId, giornata: m.giornata, squadraSlug: p.squadraSlug };
          probabilita.set(p.id, { ...cur, ballottaggioPct: p.pct });
        }
      }
      for (const [campo, stato] of [
        ['squalificati', 'squalificato'],
        ['diffidati', 'diffidato'],
        ['infortunati', 'infortunato'],
        ['inDubbio', 'in_dubbio'],
      ]) {
        for (const p of m[campo]) {
          indisponibili.push({
            id: p.id,
            nome: p.nome,
            squadraSlug: p.squadraSlug,
            ruolo: p.ruolo ?? null,
            ruoloMantra: p.ruoloMantra ?? null,
            stato,
            nota: p.nota,
            matchId: m.matchId,
            giornata: m.giornata,
          });
        }
      }
    }
    await save('indisponibili.json', {
      aggiornato: now.toISOString(),
      giornata: matches[0]?.giornata ?? null,
      totale: indisponibili.length,
      giocatori: indisponibili,
    });
  }

  // --- file unico giocatori.json: listone + statistiche + probabilità + stato
  const lst = listone ?? (await readOld('listone.json'));
  const sts = stats ?? (await readOld('statistiche.json'));
  if (lst) {
    const statsById = new Map();
    for (const r of sts?.righe ?? []) {
      const id = rowId(r);
      if (id != null) statsById.set(id, r);
    }
    const statoById = new Map();
    for (const i of indisponibili) {
      const arr = statoById.get(i.id) || [];
      arr.push({ stato: i.stato, nota: i.nota });
      statoById.set(i.id, arr);
    }
    const giocatori = lst.righe.map((r) => {
      const id = rowId(r);
      const squadraNome = r.squadra ?? r.squadra_slug ?? null;
      return {
        id,
        nome: r.nome,
        squadra: squadraNome,
        squadraSlug: r.squadra_slug ?? (squadraNome ? slugify(squadraNome) : null),
        quotazioni: r,
        statistiche: id != null ? (statsById.get(id) ?? null) : null,
        probabilita: id != null ? (probabilita.get(id) ?? null) : null,
        stato: id != null ? (statoById.get(id) ?? []) : [],
      };
    });
    await save('giocatori.json', { aggiornato: now.toISOString(), totale: giocatori.length, giocatori }, { pretty: false });
  }

  // --- meta
  const meta = {
    aggiornato: now.toISOString(),
    stagione: season,
    conteggi: {
      listone: lst?.righe?.length ?? 0,
      statistiche: sts?.righe?.length ?? 0,
      partite: partite.length,
      partiteConFormazioni: matches?.length ?? 0,
      indisponibili: indisponibili.length,
    },
    fonti: { listone: lst?.fonte ?? null, statistiche: sts?.fonte ?? null },
    errori: errors,
    files: ['giocatori', 'listone', 'statistiche', 'calendario', 'classifica', 'formazioni', 'indisponibili'].map((n) => `${n}.json`),
  };
  await save('meta.json', meta);

  log('\nRiepilogo:', JSON.stringify(meta.conteggi));
  if (errors.length) {
    console.error(`\n${errors.length} errori:\n- ${errors.join('\n- ')}`);
    process.exitCode = 2;
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
