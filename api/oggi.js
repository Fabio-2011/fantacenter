// Partite di OGGI (Serie A) -> /data/oggi.json  (e anche /api/oggi)
//
// Stessa struttura di scripts/oggi.mjs, ma generata al momento della richiesta e
// tenuta in memoria solo per il tempo giusto, in base allo stato delle partite:
//
//   almeno una partita in corso ............. 1 minuto
//   partita che inizia entro 1 ora .......... 5 minuti
//   tutto il resto (finite, lontane, nessuna) 25 minuti
//
// Il tempo viene accorciato per far scattare il cambio di fase esattamente
// 1 ora prima del calcio d'inizio e al fischio d'inizio, senza aspettare
// che la copia in memoria scada da sola.

const E = 'https://site.api.espn.com/apis/site/v2/sports/soccer/ita.1';
const H = { 'user-agent': 'Mozilla/5.0', accept: 'application/json' };

const LIVE_S = 60; // partita in corso
const PRE_S = 5 * 60; // da 1 ora prima dell'inizio
const IDLE_S = 25 * 60; // partite finite / lontane / nessuna partita
const MIN_S = 15; // mai meno di 15 secondi tra due giri su ESPN
const PRE_MS = 60 * 60 * 1000; // finestra pre-partita: 1 ora
const RITARDO_MAX_MS = 30 * 60 * 1000; // oltre 30' dall'orario senza essere partita = rinviata

const CORS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
};

const rome = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(d);
const ora = (d) =>
  new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);

const getJson = async (url) => {
  const r = await fetch(url, { headers: H, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
  return r.json();
};

// ------------------------------------------------------------------ una partita
function mappa(ev, dettagli) {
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
  };
}

// ------------------------------------------------------------------ ogni quanto aggiornare
// Restituisce { modalita, secondi }: tra quanti secondi la copia va rifatta.
export function cadenza(partite, adessoMs) {
  let secondi = IDLE_S;
  let modalita = 'riposo';
  let prossimoCambio = Infinity; // ms mancanti al prossimo cambio di fase

  for (const p of partite) {
    if (p.stato === 'in_corso') {
      secondi = Math.min(secondi, LIVE_S);
      modalita = 'live';
    } else if (p.stato === 'da_giocare') {
      const alVia = Date.parse(p.kickoff) - adessoMs;
      if (alVia <= 0) {
        // Doveva essere gia' iniziata ma ESPN dice ancora "da giocare":
        // controllo ogni minuto, a meno che sia in ritardo di oltre 30' (rinviata).
        if (-alVia <= RITARDO_MAX_MS) {
          secondi = Math.min(secondi, LIVE_S);
          modalita = 'live';
        }
      } else if (alVia <= PRE_MS) {
        secondi = Math.min(secondi, PRE_S);
        if (modalita !== 'live') modalita = 'prepartita';
        prossimoCambio = Math.min(prossimoCambio, alVia); // al fischio passa a 1 minuto
      } else {
        prossimoCambio = Math.min(prossimoCambio, alVia - PRE_MS); // si apre la finestra di 1 ora
      }
    }
  }

  const finoAlCambio = Number.isFinite(prossimoCambio) ? Math.ceil(prossimoCambio / 1000) : Infinity;
  return { modalita, secondi: Math.max(MIN_S, Math.min(secondi, finoAlCambio)) };
}

// ------------------------------------------------------------------ costruzione del JSON
export async function costruisci(now = new Date()) {
  const giorno = rome(now);
  const errori = [];
  const eventi = new Map();

  const date = [-1, 0, 1].map((off) => rome(new Date(now.getTime() + off * 86400000)).split('-').join(''));
  const risposte = await Promise.allSettled(date.map((ymd) => getJson(`${E}/scoreboard?dates=${ymd}`)));
  let falliti = 0;
  for (const r of risposte) {
    if (r.status === 'fulfilled') {
      for (const ev of r.value.events ?? []) if (rome(new Date(ev.date)) === giorno) eventi.set(ev.id, ev);
    } else {
      falliti++;
      errori.push(r.reason?.message ?? String(r.reason));
    }
  }

  const partite = (
    await Promise.all(
      [...eventi.values()].map(async (ev) => {
        try {
          let dettagli = null;
          try {
            dettagli = await getJson(`${E}/summary?event=${ev.id}`);
          } catch (e) {
            errori.push(`summary ${ev.id}: ${e.message}`);
          }
          return mappa(ev, dettagli);
        } catch (e) {
          errori.push(`evento ${ev.id}: ${e.message}`);
          return null;
        }
      }),
    )
  )
    .filter(Boolean)
    .sort((a, b) => a.kickoff.localeCompare(b.kickoff));

  const { modalita, secondi } = cadenza(partite, now.getTime());
  return {
    tuttiFalliti: falliti === date.length,
    secondi,
    dati: {
      aggiornato: now.toISOString(),
      giorno,
      totale: partite.length,
      modalita, // 'live' | 'prepartita' | 'riposo'
      prossimoAggiornamentoSec: secondi, // ogni quanto conviene richiedere questo file
      errori,
      partite,
    },
  };
}

// ------------------------------------------------------------------ copia in memoria
let copia = null; // { corpo, scade (ms), giorno }
let inCorso = null; // evita 10 richieste a ESPN se arrivano 10 utenti insieme
let riprovaDopo = 0; // dopo un errore totale aspetto 15 secondi prima di richiamare ESPN

async function rigenera(now) {
  const { tuttiFalliti, secondi, dati } = await costruisci(now);
  if (tuttiFalliti) {
    const oggi = rome(now);
    // ESPN non risponde: se ho una copia di oggi la riuso per 30 secondi
    if (copia && copia.giorno === oggi) return { ...copia, scade: now.getTime() + 30_000 };
    riprovaDopo = now.getTime() + 15_000;
    return null;
  }
  return { corpo: JSON.stringify(dati), scade: now.getTime() + secondi * 1000, giorno: dati.giorno };
}

const errore502 = () =>
  new Response(JSON.stringify({ ok: false, errore: 'ESPN non raggiungibile' }), {
    status: 502,
    headers: { ...CORS, 'Cache-Control': 'no-store' },
  });

export async function rispondi(now = new Date()) {
  const t = now.getTime();
  let hit = true;
  try {
    if (!copia || copia.scade <= t || copia.giorno !== rome(now)) {
      hit = false;
      if (t < riprovaDopo) return errore502();
      inCorso ??= rigenera(now).finally(() => {
        inCorso = null;
      });
      const nuova = await inCorso;
      if (!nuova) return errore502();
      copia = nuova;
    }
  } catch {
    return errore502();
  }
  const resta = Math.max(1, Math.ceil((copia.scade - t) / 1000));
  return new Response(copia.corpo, {
    status: 200,
    headers: { ...CORS, 'Cache-Control': `public, max-age=${resta}`, 'X-Oggi-Cache': hit ? 'HIT' : 'MISS' },
  });
}

export default async function handler() {
  return rispondi(new Date());
}
