import oggi from './api/oggi.js';

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/oggi') return oggi(request);
    return env.ASSETS.fetch(request);
  },
};
