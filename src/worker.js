// Cloudflare Worker "fantacenter"
//  - /api/oggi      -> partite di oggi LIVE da ESPN (stesso formato di /data/oggi.json, ma sempre aggiornato)
//  - /data/*, /     -> file statici creati dal build (cartella public/)
//  - cron giornaliero (04:30 UTC) -> rilancia il build tramite DEPLOY_HOOK_URL (variabile/segreto del Worker)
const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/soccer/ita.1/scoreboard';
const rome = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(d);
const ora = (d) =>
  new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);

async function buildOggi() {
  const now = new Date();
  const oggi = rome(now);
  const errori = [];
  let events = [];
  try {
    const r = await fetch(`${ESPN}?dates=${oggi.split('-').join('')}`, { headers: { 'user-agent': 'Mozilla/5.0' } });
    if (!r.ok) throw new Error(`ESPN HTTP ${r.status}`);
    events = ((await r.json()).events ?? []).filter((ev) => rome(new Date(ev.date)) === oggi);
  } catch (e) {
    errori.push(e.message);
  }

  const partite = events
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

  return { aggiornato: now.toISOString(), giorno: oggi, totale: partite.length, errori, partite };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/oggi') {
      const cache = caches.default;
      const key = new Request(`${url.origin}/api/oggi`);
      const hit = await cache.match(key);
      if (hit) return hit;
      const res = new Response(JSON.stringify(await buildOggi()), {
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'access-control-allow-origin': '*',
          'cache-control': 'public, max-age=30',
        },
      });
      ctx.waitUntil(cache.put(key, res.clone()));
      return res;
    }
    return env.ASSETS.fetch(request);
  },

  async scheduled(event, env, ctx) {
    if (env.DEPLOY_HOOK_URL) ctx.waitUntil(fetch(env.DEPLOY_HOOK_URL, { method: 'POST' }));
  },
};
