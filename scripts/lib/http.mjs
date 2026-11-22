// Piccolo wrapper su fetch con retry, timeout e User-Agent.
const UA =
  process.env.SCRAPER_UA ||
  'Mozilla/5.0 (compatible; FantaDataBot/1.0; uso personale, 1 run al giorno)';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function fetchRaw(url, { retries = 3, accept } = {}) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(url, {
        headers: {
          'user-agent': UA,
          'accept-language': 'it-IT,it;q=0.9,en;q=0.5',
          ...(accept ? { accept } : {}),
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (e) {
      lastErr = e;
      if (i < retries) await sleep(1500 * (i + 1));
    }
  }
  throw new Error(`Fetch fallito ${url}: ${lastErr?.message}`);
}

export async function fetchText(url, opts) {
  return (await fetchRaw(url, opts)).text();
}

export async function fetchBuffer(url, opts) {
  return Buffer.from(await (await fetchRaw(url, opts)).arrayBuffer());
}
