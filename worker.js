import oggi from './api/oggi.js';

const CORS_PREFLIGHT = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': '*',
};

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);

    // Il file "oggi" non e' piu' statico: lo genera il Worker (1 min live, 5 min pre-partita, 25 min altrimenti)
    if (pathname === '/data/oggi.json' || pathname === '/api/oggi') {
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_PREFLIGHT });
      let res;
      try {
        res = await oggi(request);
      } catch {
        res = null;
      }
      if (res && res.status < 500) return res;
      // ESPN non raggiungibile: ripiego sull'ultimo snapshot salvato dal workflow GitHub
      if (pathname === '/data/oggi.json') return env.ASSETS.fetch(request);
      return res ?? new Response('errore', { status: 502 });
    }

    return env.ASSETS.fetch(request);
  },
};
