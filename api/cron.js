// Chiamato ogni giorno dal cron di Vercel: rilancia un deploy, che riesegue lo scraper.
export default async function handler(req, res) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.authorization !== `Bearer ${secret}`) {
    return res.status(401).json({ ok: false, error: 'non autorizzato' });
  }
  const hook = process.env.DEPLOY_HOOK_URL;
  if (!hook) return res.status(500).json({ ok: false, error: 'manca DEPLOY_HOOK_URL' });

  const r = await fetch(hook, { method: 'POST' });
  return res.status(r.ok ? 200 : 502).json({ ok: r.ok, status: r.status });
}
