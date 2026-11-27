// Classifica (ESPN + calcolo di riserva) e ruoli dei giocatori.
import { fetchText } from './http.mjs';
import { slugify } from './parse.mjs';

const ALIAS = {
  'inter-milan': 'inter',
  internazionale: 'inter',
  'fc-internazionale': 'inter',
  'internazionale-milano': 'inter',
  'hellas-verona': 'verona',
  'verona-fc': 'verona',
  'ac-milan': 'milan',
};

// Trasforma il nome ESPN nello slug usato da fantacalcio.it (es. "AC Milan" -> "milan")
export function mapSlug(name, known) {
  const s = slugify(name);
  if (ALIAS[s]) return ALIAS[s];
  if (known.includes(s)) return s;
  const hit = known
    .filter((k) => s === k || s.split('-').includes(k) || s.includes(k))
    .sort((a, b) => b.length - a.length)[0];
  return hit ?? s;
}

export async function fetchClassificaEspn(known = []) {
  const url = 'https://site.api.espn.com/apis/v2/sports/soccer/ita.1/standings';
  const json = JSON.parse(await fetchText(url, { accept: 'application/json' }));
  const entries = json.children?.[0]?.standings?.entries ?? json.standings?.entries ?? [];
  const stat = (e, n) => e.stats?.find((s) => s.name === n)?.value ?? null;
  const rows = entries.map((e) => ({
    posizione: stat(e, 'rank'),
    squadra: e.team?.displayName ?? e.team?.name,
    squadraSlug: mapSlug(e.team?.displayName ?? e.team?.name ?? '', known),
    punti: stat(e, 'points'),
    giocate: stat(e, 'gamesPlayed'),
    vinte: stat(e, 'wins'),
    pareggiate: stat(e, 'ties'),
    perse: stat(e, 'losses'),
    golFatti: stat(e, 'pointsFor'),
    golSubiti: stat(e, 'pointsAgainst'),
    differenzaReti: stat(e, 'pointDifferential'),
    espnId: e.team?.id ?? null,
  }));
  rows.sort(
    (a, b) =>
      (a.posizione ?? 99) - (b.posizione ?? 99) ||
      (b.punti ?? 0) - (a.punti ?? 0) ||
      (b.differenzaReti ?? 0) - (a.differenzaReti ?? 0),
  );
  rows.forEach((r, i) => {
    if (r.posizione == null) r.posizione = i + 1;
  });
  return rows;
}

// Riserva: classifica calcolata dalle partite finite del calendario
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

// Ruolo Classic (P/D/C/A) e Mantra per id giocatore, dal listone
export function buildRoleMap(righe) {
  const map = new Map();
  for (const r of righe) {
    const id = r.id ?? r.Id;
    if (id == null) continue;
    map.set(Number(id), {
      ruolo: r.r ?? r.ruolo ?? r.ruolo_classic ?? r.ruolo_c ?? null,
      ruoloMantra: r.rm ?? r.ruolo_mantra ?? r.ruolo_m ?? null,
    });
  }
  return map;
      }
