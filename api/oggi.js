// JSON live delle partite di oggi (Serie A) -> https://fantacenter.vercel.app/api/oggi
// Legge ESPN ad ogni richiesta (cache 30 secondi) e restituisce lo stesso formato di /data/oggi.json
const E = 'https://site.api.espn.com/apis/site/v2/sports/soccer/ita.1/scoreboard';
const rome = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(d);
const ora = (d) =>
  new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);

export default async function handler(req, res) {
  const now = new Date();
  const oggi = rome(now);
  const eventi = new Map();
  const errori = [];

  for (const off of [-1, 0, 1]) {
    const ymd = rome(new Date(now.getTime() + off * 86400000)).split('-').join('');
    try {
      const r = await fetch(`${E}?dates=${ymd}`, { headers: { 'user-agent': 'Mozilla/5.0' } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      for (const ev of j.events ?? []) if (rome(new Date(ev.date)) === oggi) eventi.set(ev.id, ev);
    } catch (e) {
      errori.push(e.message);
    }
  }

  const partite = [...eventi.values()]
    .map((ev) => {
      const c = ev.competitions?.[0] ?? {};
      const team = (side) => {
        const t = c.competitors?.find((x) => x.homeAway === side);
        const n = Number(t?.score?.value ?? t?.score);
        return t ? { id: t.team?.id, nome: t.team?.displayName, gol: Number.isFinite(n) ? n : null } : null;
      };
      const k = new Date(ev.date);
      const st = ev.status?.type ?? {};
      return {
        id: ev.id,
        nome: ev.name,
        kickoff: k.toISOString(),
        oraLocale: ora(k),
        stato: st.state === 'post' ? 'finita' : st.state === 'in' ? 'in_corso' : 'da_giocare',
        statoEspn: st.description ?? null,
        minuto: ev.status?.displayClock ?? null,
        casa: team('home'),
        trasferta: team('away'),
        eventi: c.details ?? [],
      };
    })
    .sort((a, b) => a.kickoff.localeCompare(b.kickoff));

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=30');
  res.status(200).json({ aggiornato: now.toISOString(), giorno: oggi, totale: partite.length, errori, partite });
          }
