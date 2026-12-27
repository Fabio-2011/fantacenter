// Piccolo wrapper su fetch con retry, timeout e intestazioni da browser vero.
const UA =
  process.env.SCRAPER_UA ||
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function fetchRaw(url, { retries = 2, accept, browser = false } = {}) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(url, {
        headers: {
          'user-agent': UA,
          accept: accept || 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
          'accept-language': 'it-IT,it;q=0.9,en-US;q=0.7,en;q=0.5',
          'cache-control': 'no-cache',
          pragma: 'no-cache',
          'upgrade-insecure-requests': '1',
          'sec-ch-ua': '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
          'sec-ch-ua-mobile': '?0',
          'sec-ch-ua-platform': '"Windows"',
          'sec-fetch-dest': 'document',
          'sec-fetch-mode': 'navigate',
          'sec-fetch-site': browser ? 'same-origin' : 'none',
          'sec-fetch-user': '?1',
          ...(browser ? { referer: 'https://www.fantacalcio.it/quotazioni-fantacalcio' } : {}),
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) {
        const e = new Error(`HTTP ${res.status}`);
        e.status = res.status;
        throw e;
      }
      return res;
    } catch (e) {
      lastErr = e;
      if (e.status === 401 || e.status === 403) break; // bloccato: inutile riprovare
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
