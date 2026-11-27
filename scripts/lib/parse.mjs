// Parser per le pagine di fantacalcio.it.
// Strategia: invece di dipendere da classi CSS (che cambiano), si appiattisce la pagina
// in una sequenza di "token" (titoli, link, testo) in ordine di documento e si
// riconoscono i pattern dagli URL dei link (/serie-a/squadre/<team>/<giocatore>/<id>).
import * as cheerio from 'cheerio';
import * as XLSX from 'xlsx';

export const MATCH_RE = /\/serie-a\/calendario\/(\d+)\/([\d-]+)\/([^/?#]+)\/(\d+)/;
export const PLAYER_RE = /\/serie-a\/squadre\/([^/?#]+)\/([^/?#]+)\/(\d+)\/?$/;
export const TEAM_RE = /\/serie-a\/squadre\/([^/?#]+)\/?$/;
const PCT_RE = /^(\d{1,3})\s*%$/;
const FORMATION_RE = /^\d(?:-\d){1,4}$/;
const DAYLINE_RE = /^(?:lun|mar|mer|gio|ven|sab|dom)\w*\s+\d{1,2}\s+\w+,\s*\d{1,2}:\d{2}$/i;

const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
const dec = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

export function slugify(s) {
  return clean(s)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function normKey(s) {
  return slugify(String(s)).replace(/-/g, '_');
}

export function parseNum(s) {
  if (s == null) return null;
  if (typeof s === 'number') return s;
  const t = String(s).trim().replace(',', '.');
  if (t === '' || t === '-') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

// ---------------------------------------------------------------- tokenizer
export function tokenize($) {
  const out = [];
  const root = $('main').get(0) || $('body').get(0);
  const SKIP = new Set(['script', 'style', 'noscript', 'svg', 'head']);
  const walk = (node) => {
    if (node.type === 'text') {
      const t = clean(node.data);
      if (t) out.push({ t: 'txt', text: t });
      return;
    }
    if (node.type !== 'tag') return;
    if (SKIP.has(node.name)) return;
    if (node.name === 'a') {
      out.push({ t: 'a', href: node.attribs?.href || '', text: clean($(node).text()) });
      return;
    }
    if (/^h[1-6]$/.test(node.name)) {
      out.push({ t: 'h', level: Number(node.name[1]), text: clean($(node).text()) });
    }
    for (const c of node.children || []) walk(c);
  };
  if (root) walk(root);
  return out;
}

// ------------------------------------------------------------ probabili formazioni
export function parseFormazioni(html) {
  const $ = cheerio.load(html);
  const tk = tokenize($);
  const matches = new Map();
  let cur = null;
  let section = null; // lineup | ballottaggi | squalificati | diffidati | infortunati | inDubbio | presentazione
  let lineup = null;
  let bench = false;
  let battle = null;
  let presTeam = null;

  const listSections = {
    squalificati: 'squalificati',
    diffidati: 'diffidati',
    infortunati: 'infortunati',
    inDubbio: 'inDubbio',
  };

  for (let i = 0; i < tk.length; i++) {
    const k = tk[i];

    if (k.t === 'a') {
      const m = MATCH_RE.exec(k.href);
      if (m) {
        const id = m[4];
        if (!matches.has(id)) {
          matches.set(id, {
            matchId: Number(id),
            giornata: Number(m[1]),
            stagione: m[2],
            slug: dec(m[3]),
            kickoffText: null,
            stadio: null,
            aggiornamento: null,
            formazioni: [],
            ballottaggi: [],
            squalificati: [],
            diffidati: [],
            infortunati: [],
            inDubbio: [],
            presentazione: {},
          });
        }
        cur = matches.get(id);
        section = null;
        lineup = null;
        bench = false;
        battle = null;
        continue;
      }
      if (/\/infortunati-serie-a\/?$/.test(k.href)) {
        if (cur) section = 'infortunati';
        continue;
      }
      const p = PLAYER_RE.exec(k.href);
      if (!p || !cur) continue;
      const player = { id: Number(p[3]), nome: k.text, squadraSlug: p[1] };
      const next = tk[i + 1];
      const nextPct = next?.t === 'txt' && PCT_RE.exec(next.text);

      if (section === 'lineup') {
        if (nextPct && lineup) {
          (bench ? lineup.panchina : lineup.titolari).push({ ...player, pct: Number(nextPct[1]) });
          if (!lineup.squadraSlug) lineup.squadraSlug = player.squadraSlug;
          i++;
        }
      } else if (section === 'ballottaggi') {
        if (nextPct) {
          if (!battle) {
            battle = { giocatori: [] };
            cur.ballottaggi.push(battle);
          }
          battle.giocatori.push({ ...player, pct: Number(nextPct[1]) });
          i++;
        }
      } else if (listSections[section]) {
        const entry = { ...player, nota: null };
        if (
          next?.t === 'txt' &&
          !/^nessun calciatore$/i.test(next.text) &&
          !PCT_RE.test(next.text)
        ) {
          entry.nota = next.text;
          i++;
        }
        cur[listSections[section]].push(entry);
      }
      continue;
    }

    if (k.t === 'h' && cur) {
      const text = k.text.toLowerCase();
      if (k.level === 3) {
        if (text.startsWith('presentazione')) {
          section = 'presentazione';
          lineup = null;
        } else {
          section = 'lineup';
          bench = false;
          let formazione = null;
          for (let j = i + 1; j <= i + 3 && j < tk.length; j++) {
            if (tk[j].t === 'txt' && FORMATION_RE.test(tk[j].text)) {
              formazione = tk[j].text;
              break;
            }
          }
          const inHeading = k.text.match(/\d(?:-\d){1,4}/);
          lineup = {
            squadra: k.text.replace(/\d(?:-\d){1,4}/, '').trim(),
            squadraSlug: null,
            modulo: formazione || inHeading?.[0] || null,
            titolari: [],
            panchina: [],
          };
          cur.formazioni.push(lineup);
        }
      } else if (k.level === 4) {
        if (section === 'presentazione' && !/^(ballottaggi|squalificati|diffidati|in dubbio)$/.test(text)) {
          presTeam = k.text;
        } else if (text === 'ballottaggi') section = 'ballottaggi';
        else if (text === 'squalificati') section = 'squalificati';
        else if (text === 'diffidati') section = 'diffidati';
        else if (text === 'in dubbio') section = 'inDubbio';
        battle = null;
      }
      continue;
    }

    if (k.t === 'txt' && cur) {
      if (/^panchina$/i.test(k.text)) bench = true;
      else if (/^grafico ballottaggio$/i.test(k.text) && section === 'ballottaggi') {
        battle = { giocatori: [] };
        cur.ballottaggi.push(battle);
      } else if (/^ultimo aggiornamento/i.test(k.text)) {
        cur.aggiornamento = k.text.replace(/^ultimo aggiornamento\s*/i, '');
      } else if (!cur.kickoffText && DAYLINE_RE.test(k.text)) {
        cur.kickoffText = k.text;
        const nx = tk[i + 1];
        if (nx?.t === 'txt') cur.stadio = nx.text;
      } else if (section === 'presentazione' && presTeam && k.text.length > 40) {
        cur.presentazione[presTeam] = ((cur.presentazione[presTeam] || '') + ' ' + k.text).trim();
      }
    }
  }

  // tieni solo le partite con dettaglio (le altre sono solo l'elenco in testa alla pagina)
  const detailed = [...matches.values()].filter((m) => m.formazioni.length > 0);
  // elimina i ballottaggi vuoti
  for (const m of detailed) m.ballottaggi = m.ballottaggi.filter((b) => b.giocatori.length > 0);
  return detailed;
}

// ------------------------------------------------------------------ calendario
function zonedToUtcMs(y, mo, d, h, mi, timeZone = 'Europe/Rome') {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(new Date(guess));
  const g = Object.fromEntries(parts.map((p) => [p.type, Number(p.value)]));
  const asUtc = Date.UTC(g.year, g.month - 1, g.day, g.hour, g.minute);
  return guess - (asUtc - guess);
}

export function parseCalendarioGiornata(html, giornata, now = new Date()) {
  const $ = cheerio.load(html);
  const tk = tokenize($);
  const out = [];
  const seen = new Set();
  let teams = [];
  const TIME_RE = /(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})\s*(.*)$/;
  const DAY_RE = /^(?:lun|mar|mer|gio|ven|sab|dom)\w*\s+\d/i;

  for (let i = 0; i < tk.length; i++) {
    const k = tk[i];
    if (k.t !== 'a') continue;
    const m = MATCH_RE.exec(k.href);
    if (m) {
      const id = Number(m[4]);
      if (Number(m[1]) !== giornata || seen.has(id)) {
        teams = [];
        continue;
      }
      seen.add(id);
      const startYear = Number(m[2].split('-')[0]);
      const uniq = teams.filter((t, idx) => teams.findIndex((x) => x.slug === t.slug) === idx);
      const [home, away] = uniq.slice(-2);
      const sc = /^(\d+)\s*-\s*(\d+)/.exec(k.text);

      // data/ora/stadio: possono stare nello stesso testo o in testi separati
      const cands = [k.text];
      for (let j = i + 1; j <= i + 5 && j < tk.length; j++) {
        if (tk[j].t === 'a' && MATCH_RE.test(tk[j].href)) break;
        if (tk[j].t === 'txt') cands.push(tk[j].text);
      }
      let dm = null;
      let stadio = null;
      for (let c = 0; c < cands.length; c++) {
        const r = TIME_RE.exec(cands[c]);
        if (!r) continue;
        dm = r;
        const rest = clean(r[5]);
        if (rest) stadio = rest;
        else {
          const nx = cands[c + 1];
          if (nx && !TIME_RE.test(nx) && !/^\d+\s*-\s*\d+$/.test(nx) && !DAY_RE.test(nx)) stadio = nx;
        }
        break;
      }

      let kickoff = null;
      let orarioLocale = null;
      let stato = 'da_giocare';
      if (dm) {
        const [day, month, hh, mi] = dm.slice(1, 5).map(Number);
        const placeholder = day === 1 && month === 1 && hh === 1 && mi === 0; // "01/01 01:00" = data non ancora fissata
        if (!placeholder) {
          const year = month >= 7 ? startYear : startYear + 1;
          const ms = zonedToUtcMs(year, month, day, hh, mi);
          kickoff = new Date(ms).toISOString();
          orarioLocale = `${dm[1]}/${dm[2]} ${dm[3]}:${dm[4]}`;
          if (now.getTime() >= ms + 2 * 3600_000) stato = 'finita';
          else if (now.getTime() >= ms) stato = 'in_corso';
        }
      }

      out.push({
        matchId: id,
        giornata,
        stagione: m[2],
        slug: dec(m[3]),
        casa: home?.name || home?.slug || null,
        casaSlug: home?.slug || null,
        trasferta: away?.name || away?.slug || null,
        trasfertaSlug: away?.slug || null,
        kickoff,
        orarioLocale,
        stadio,
        stato,
        golCasa: sc && stato !== 'da_giocare' ? Number(sc[1]) : null,
        golTrasferta: sc && stato !== 'da_giocare' ? Number(sc[2]) : null,
      });
      teams = [];
      continue;
    }
    const t = TEAM_RE.exec(k.href);
    if (t && !PLAYER_RE.test(k.href)) {
      teams.push({ slug: t[1], name: k.text.length > 3 ? k.text : null });
    }
  }
  return out;
}

// ------------------------------------------------------------------ classifica
export function parseClassifica(html) {
  const $ = cheerio.load(html);
  const rows = [];
  $('table').each((_, tbl) => {
    const head = clean($(tbl).find('th').text());
    if (!/\bPt\b/.test(head) || !/\bGf\b/.test(head)) return;
    $(tbl)
      .find('tr')
      .each((__, tr) => {
        const cells = $(tr)
          .find('td')
          .map((___, td) => clean($(td).text()))
          .get();
        if (cells.length < 8) return;
        const link = $(tr).find('a').filter((___, a) => TEAM_RE.test($(a).attr('href') || '')).first();
        if (!link.length) return;
        const slug = TEAM_RE.exec(link.attr('href'))[1];
        const nums = cells.slice(2).map((c) => (/^-?\d+$/.test(c) ? Number(c) : null)).filter((n) => n !== null);
        if (nums.length < 8) return;
        const [pt, g, v, p, s, gf, gs, dr] = nums;
        rows.push({
          posizione: Number(cells[0]),
          squadra: clean(link.text()),
          squadraSlug: slug,
          punti: pt,
          giocate: g,
          vinte: v,
          pareggiate: p,
          perse: s,
          golFatti: gf,
          golSubiti: gs,
          differenzaReti: dr,
        });
      });
    if (rows.length) return false;
  });
  return rows;
}

// -------------------------------------------------- listone e statistiche (Excel)
export function parseExcelTable(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const sheetName = wb.SheetNames.find((n) => /tutti/i.test(n)) || wb.SheetNames[0];
  const aoa = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: null, raw: true });
  const headerIdx = aoa.findIndex((r) => r.some((c) => typeof c === 'string' && /^nome$/i.test(c.trim())));
  if (headerIdx < 0) throw new Error('Intestazione "Nome" non trovata nell\'Excel');
  const headers = aoa[headerIdx].map((h, i) => (h == null || h === '' ? `col_${i}` : normKey(h)));
  const rows = [];
  for (const r of aoa.slice(headerIdx + 1)) {
    if (!r || r.every((c) => c == null || c === '')) continue;
    const obj = {};
    headers.forEach((h, i) => {
      obj[h] = r[i] ?? null;
    });
    if (obj.nome == null) continue;
    rows.push(obj);
  }
  return { sheet: sheetName, colonne: headers, righe: rows };
}

// ----------------------------------------- listone e statistiche (fallback HTML)
export const PRICE_COLS = ['squadra', 'qt_i', 'qt_a', 'fvm', 'qt_i_m', 'qt_a_m', 'fvm_m'];
export const STATS_COLS = ['squadra', 'pv', 'mv', 'fm', 'gol', 'gs', 'rig', 'rp', 'ass', 'amm', 'esp'];

export function parseHtmlPlayerTable(html, cols) {
  const $ = cheerio.load(html);
  const rows = [];
  $('tr').each((_, tr) => {
    const a = $(tr)
      .find('a')
      .filter((__, el) => PLAYER_RE.test($(el).attr('href') || ''))
      .first();
    if (!a.length) return;
    const p = PLAYER_RE.exec(a.attr('href'));
    const cells = $(tr)
      .find('td')
      .map((__, td) => clean($(td).text()))
      .get();
    const nome = clean(a.text());
    const rest = cells.filter((c) => c !== '' && c !== nome);
    const asterisco = rest.includes('*');
    const vals = rest.filter((c) => c !== '*');
    const obj = { id: Number(p[3]), nome, squadra_slug: p[1], asterisco };
    cols.forEach((c, i) => {
      const v = vals[i];
      obj[c] = c === 'squadra' || c === 'rig' ? (v ?? null) : parseNum(v);
    });
    rows.push(obj);
  });
  return { sheet: 'html', colonne: ['id', 'nome', ...cols], righe: rows };
}

export function detectSeasonFromQuotazioni(html) {
  const m = /\/api\/v1\/Excel\/prices\/(\d+)\/(\d+)/i.exec(html);
  const label = /Stagione\s+(\d{4}\/\d{2})/.exec(html)?.[1] || null;
  return m ? { id: Number(m[1]), modalita: Number(m[2]), label } : { id: null, modalita: 1, label };
                                       }
