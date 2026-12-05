// Partite di OGGI (Serie A) da ESPN -> public/data/oggi.json
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'data');
const E = 'https://site.api.espn.com/apis/site/v2/sports/soccer/ita.1';
const H = { 'user-agent': 'Mozilla/5.0', accept: 'application/json' };
const rome = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(d);
const ora = (d) => new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);

const getJson = async (url) => {
  const r = await fetch(url, { headers: H });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
  return r.json();
};

const now = new Date();
const oggi = rome(now);
const errori = [];
const partite = [];

try {
  const eventi = new Map();
  for (const off of [-1, 0, 1]) {
    const d = new Date(now.getTime() + off * 86400000);
    const ymd = rome(d).split('-').join('');
    try {
      const j = await getJson(`${E}/scoreboard?dates=${ymd}`);
      for (const ev of j.events ?? []) if (rome(new Date(ev.date)) === oggi) eventi.set(ev.id, ev);
    } catch (e) {
      errori.push(e.message);
    }
  }

  for (const ev of eventi.values()) {
    try {
      const c = ev.competitions?.[0] ?? {};
      const team = (side) => {
        const t = c.competitors?.find((x) => x.homeAway === side);
        if (!t) return null;
        return {
          id: t.team?.id,
          nome: t.team?.displayName,
          sigla: t.team?.abbreviation,
          logo: t.team?.logo,
          gol: t.score != null && t.score !== '' ? Number(t.score?.value ?? t.score) : null,
          vincente: t.winner ?? null,
          forma: t.form ?? null,
          record: (t.records ?? []).map((r) => ({ tipo: r.name, valore: r.summary })),
          statistiche: t.statistics ?? [],
        };
      };
      let dettagli = null;
      try {
        dettagli = await getJson(`${E}/summary?event=${ev.id}`);
      } catch (e) {
        errori.push(`summary ${ev.id}: ${e.message}`);
      }
      const k = new Date(ev.date);
      const st = ev.status?.type ?? {};
      partite.push({
        id: ev.id,
        nome: ev.name,
        kickoff: k.toISOString(),
        oraLocale: ora(k),
        stato: st.state === 'post' ? 'finita' : st.state === 'in' ? 'in_corso' : 'da_giocare',
        statoEspn: st.description ?? null,
        minuto: ev.status?.displayClock ?? null,
        periodo: ev.status?.period ?? null,
        stadio: c.venue?.fullName ?? null,
        citta: c.venue?.address?.city ?? null,
        casa: team('home'),
        trasferta: team('away'),
        quote: c.odds ?? dettagli?.odds ?? null,
        tv: c.broadcasts ?? c.geoBroadcasts ?? null,
        arbitri: dettagli?.gameInfo?.officials ?? null,
        spettatori: dettagli?.gameInfo?.attendance ?? null,
        eventi: c.details ?? dettagli?.keyEvents ?? null,
        formazioni: dettagli?.rosters ?? null,
        statisticheSquadre: dettagli?.boxscore?.teams ?? null,
        commento: dettagli?.commentary ?? null,
        link: ev.links?.[0]?.href ?? null,
      });
    } catch (e) {
      errori.push(`evento ${ev.id}: ${e.message}`);
    }
  }
  partite.sort((a, b) => a.kickoff.localeCompare(b.kickoff));
} catch (e) {
  errori.push(`generale: ${e.message}`);
}

await mkdir(OUT, { recursive: true });
await writeFile(
  path.join(OUT, 'oggi.json'),
  JSON.stringify({ aggiornato: now.toISOString(), giorno: oggi, totale: partite.length, errori, partite }, null, 1),
);
console.log(`oggi.json: ${partite.length} partite del ${oggi}`);
