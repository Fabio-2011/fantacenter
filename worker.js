import cronHandler from './api/cron.js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/cron') {
      const req = { headers: Object.fromEntries(request.headers.entries()) };
      let status = 200;
      let body = '';
      const res = {
        status(c) { status = c; return this; },
        json(d) { body = JSON.stringify(d); return this; }
      };
      await cronHandler(req, res);
      return new Response(body, { status, headers: { 'Content-Type': 'application/json' } });
    }
    return env.ASSETS.fetch(request);
  },
  async scheduled(event, env, ctx) {
    if (env.DEPLOY_HOOK_URL) {
      await fetch(env.DEPLOY_HOOK_URL, { method: 'POST' });
    }
  }
};
