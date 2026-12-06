// Piccolo wrapper su fetch con retry, timeout e User-Agent.
const UA =
  process.env.SCRAPER_UA ||
  'Mozilla/5.0 (compatible; FantaDataBot/1.0; uso personale, 1 run al giorno)';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

export async function fetchRaw(url, { retries = 3, accept, browser = false } = {}) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(url, {
        headers: {
          'user-agent': browser ? CHROME_UA : UA,
          'accept-language': 'it-IT,it;q=0.9,en;q=0.5',
          ...(browser ? { referer: 'https://www.fantacalcio.it/quotazioni-fantacalcio' } : {}),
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
