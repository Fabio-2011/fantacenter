// Classifica e calendario da ESPN (+ calcolo di riserva) e ruoli dei giocatori.
import { fetchText, sleep } from './http.mjs';
import { slugify } from './parse.mjs';

const ESPN = 'https://site.api.espn.com/apis';
const ALIAS = {
  'inter-milan': 'inter',
  internazionale: 'inter',
  'fc-internazionale': 'inter',
  'internazionale-milano': 'inter',
  'hellas-verona': 'verona',
  'verona-fc': 'verona',
  'ac-milan': 'milan',
};

// "AC Milan" -> "milan" (slug usato da fantacalcio.it)
export function mapSlug(name, known) {
  const s = slugify(name);
  if (ALIAS[s]) return ALIAS[s];
  if (known.includes(s)) return s;
  const hit = known
    .filter((k) => s === k || s.split('-').includes(k) || s.includes(k))
    .sort((a, b) => b.length - a.length)[0];
  return hit ?? s;
}

// ------------------------------------------------------------ classifica ESPN
export async function fetchClassificaEspn(known = []) {
  const json = JSON.parse(await fetchText(`${ESPN}/v2/sports/soccer/ita.1/standings`, { accept: 'application/json' }));
  const entries = json.children?.[0]?.standings?.entries ?? json.standings?.entries ?? [];
  const stat = (e, ...names) => {
    for (const s of e.stats ?? []) {
      if (names.includes(s.name) || names.includes(s.abbreviation) || names.includes(s.shortDisplayName)) {
        const v = Number(s.value ?? s.displayValue);
        if (Number.isFinite(v)) return v;
      }
    }
    return null;
  };
  const rows = entries.map((e) => ({
    posizione: stat(e, 'rank', 'R'),
    squadra: e.team?.displayName ?? e.team?.name,
    squadraSlug: mapSlug(e.team?.displayName ?? e.team?.name ?? '', known),
    punti: stat(e, 'points', 'P', 'PTS'),
    giocate: stat(e, 'gamesPlayed', 'GP'),
    vinte: stat(e, 'wins', 'W'),
    pareggiate: stat(e, 'ties', 'draws', 'D'),
    perse: stat(e, 'losses', 'L'),
    golFatti: stat(e, 'pointsFor', 'F', 'GF'),
    golSubiti: stat(e, 'pointsAgainst', 'A', 'GA'),
    differenzaReti: stat(e, 'pointDifferential', 'GD'),
    espnId: e.team?.id ?? null,
  }));
  if (rows.length === 0 || rows.some((r) => r.punti == null || r.giocate == null)) {
    throw new Error('ESPN ha restituito valori vuoti');
  }
  rows.sort((a, b) => b.punti - a.punti || (b.differenzaReti ?? 0) - (a.differenzaReti ?? 0));
  rows.forEach((r, i) => (r.posizione = r.posizione ?? i + 1));
  return rows;
}

// Riserva: classifica calcolata dalle partite finite
export function calcolaClassifica(partite) {
  const t = new Map();
  const get = (slug, nome) => {
    if (!t.has(slug))
      t.set(slug, { squadra: nome, squadraSlug: slug, punti: 0, giocate: 0, vinte: 0, pareggiate: 0, perse: 0, golFatti: 0, golSubiti: 0 });
    return t.get(slug);
  };
  for (const p of partite) {
    if (!p.casaSlug || !p.trasfertaSlug) continue;
    const a = get(p.casaSlug, p.casa);
    const b = get(p.trasfertaSlug, p.trasferta);
    if (p.stato !== 'finita' || p.golCasa == null || p.golTrasferta == null) continue;
    a.giocate++;
    b.giocate++;
    a.golFatti += p.golCasa;
    a.golSubiti += p.golTrasferta;
    b.golFatti += p.golTrasferta;
    b.golSubiti += p.golCasa;
    if (p.golCasa > p.golTrasferta) {
      a.vinte++;
      a.punti += 3;
      b.perse++;
    } else if (p.golCasa < p.golTrasferta) {
      b.vinte++;
      b.punti += 3;
      a.perse++;
    } else {
      a.pareggiate++;
      b.pareggiate++;
      a.punti++;
      b.punti++;
    }
  }
  const rows = [...t.values()].map((r) => ({ ...r, differenzaReti: r.golFatti - r.golSubiti }));
  rows.sort((x, y) => y.punti - x.punti || y.differenzaReti - x.differenzaReti || y.golFatti - x.golFatti);
  rows.forEach((r, i) => (r.posizione = i + 1));
  return rows;
}

// ------------------------------------------------ date, stadi e risultati da ESPN
const fmtRome = new Intl.DateTimeFormat('it-IT', {
  timeZone: 'Europe/Rome',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
function orarioRoma(iso) {
  const p = Object.fromEntries(fmtRome.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month} ${p.hour}:${p.minute}`;
}

function rowFromEvent(ev, known) {
  const c = ev.competitions?.[0];
  const home = c?.competitors?.find((x) => x.homeAway === 'home');
  const away = c?.competitors?.find((x) => x.homeAway === 'away');
  if (!home || !away || !ev.date) return null;
  const state = ev.status?.type?.state ?? c.status?.type?.state;
  const stato = state === 'post' ? 'finita' : state === 'in' ? 'in_corso' : 'da_giocare';
  const sc = (s) => {
    if (s == null) return null;
    const n = Number(typeof s === 'object' ? (s.value ?? s.displayValue) : s);
    return Number.isFinite(n) ? n : null;
  };
  const hn = home.team?.displayName ?? home.team?.name;
  const an = away.team?.displayName ?? away.team?.name;
  return {
    id: ev.id,
    key: `${mapSlug(hn, known)}|${mapSlug(an, known)}`,
    kickoff: new Date(ev.date).toISOString(),
    orarioLocale: orarioRoma(ev.date),
    stadio: c.venue?.fullName ?? null,
    stato,
    golCasa: stato === 'da_giocare' ? null : sc(home.score),
    golTrasferta: stato === 'da_giocare' ? null : sc(away.score),
  };
}

export async function fetchEspnPartite(known, startYear) {
  const byId = new Map();
  const add = (events) => {
    for (const ev of events) {
      const r = rowFromEvent(ev, known);
      if (r) byId.set(r.id, r);
    }
  };
  const getEvents = async (url) => JSON.parse(await fetchText(url, { accept: 'application/json' })).events ?? [];

  // Tentativo 1: scoreboard a mesi (senza limit)
  for (let i = 0; i < 11; i++) {
    const y = startYear + (i + 7 >= 12 ? 1 : 0);
    const m = ((i + 7) % 12) + 1;
    const mm = String(m).padStart(2, '0');
    const last = new Date(y, m, 0).getDate();
    try {
      add(await getEvents(`${ESPN}/site/v2/sports/soccer/ita.1/scoreboard?dates=${y}${mm}01-${y}${mm}${last}`));
    } catch (e) {
      console.error(`  ESPN scoreboard ${y}-${mm}: ${e.message}`);
    }
    await sleep(250);
  }

  // Tentativo 2: calendario di ogni squadra
  if (byId.size < 300) {
    const st = JSON.parse(await fetchText(`${ESPN}/v2/sports/soccer/ita.1/standings`, { accept: 'application/json' }));
    const ids = (st.children?.[0]?.standings?.entries ?? []).map((e) => e.team?.id).filter(Boolean);
    for (const id of ids) {
      for (const q of ['', '?fixture=true']) {
        try {
          add(await getEvents(`${ESPN}/site/v2/sports/soccer/ita.1/teams/${id}/schedule${q}`));
        } catch (e) {
          console.error(`  ESPN team ${id}${q}: ${e.message}`);
        }
        await sleep(200);
      }
    }
  }

  const out = [...byId.values()];
  console.log(`  ESPN: ${out.length} partite scaricate`);
  if (out.length < 100) throw new Error(`ESPN: trovate solo ${out.length} partite`);
  return out;
}

// ------------------------------------------------------------------- ruoli
// Cerca da solo nel listone le colonne dei ruoli guardando i valori.
export function buildRoleMap(righe) {
  const map = new Map();
  const keys = Object.keys(righe[0] ?? {});
  const CLASSIC = new Set(['p', 'd', 'c', 'a']);
  const MANTRA = new Set(['por', 'dd', 'ds', 'dc', 'b', 'e', 'm', 'c', 'w', 't', 'a', 'pc']);
  const vals = (k) => righe.map((r) => r[k]).filter((v) => typeof v === 'string' && v.trim() !== '');
  const toks = (v) => v.toLowerCase().split(/[;,/\s]+/).filter(Boolean);

  const classicKey = keys.find((k) => {
    const v = vals(k);
    return v.length > righe.length * 0.8 && v.every((x) => CLASSIC.has(x.trim().toLowerCase())) && v.some((x) => x.trim().toLowerCase() === 'p');
  });
  const mantraKey = keys.find((k) => {
    if (k === classicKey) return false;
    const v = vals(k);
    return (
      v.length > righe.length * 0.8 &&
      v.every((x) => toks(x).every((t) => MANTRA.has(t))) &&
      v.some((x) => toks(x).some((t) => ['por', 'dc', 'pc'].includes(t)))
    );
  });
  console.log(`  ruoli: colonna Classic = ${classicKey ?? 'NON TROVATA'}, Mantra = ${mantraKey ?? 'NON TROVATA'}`);

  for (const r of righe) {
    const id = r.id ?? r.Id;
    if (id == null) continue;
    map.set(Number(id), {
      ruolo: classicKey ? String(r[classicKey]).trim().toUpperCase() : null,
      ruoloMantra: mantraKey ? String(r[mantraKey]).trim() : null,
    });
  }
  return map;
            }
