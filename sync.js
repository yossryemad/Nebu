// Nebu sync backend (Vercel function). Needs: Upstash Redis connected to the project, and NEBU_PIN set.
const crypto = require('crypto');
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOK = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const PIN = process.env.NEBU_PIN;

async function redis(cmd) {
  const r = await fetch(URL_, { method: 'POST', headers: { Authorization: 'Bearer ' + TOK, 'Content-Type': 'application/json' }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}
const same = (a, b) => {
  const x = crypto.createHash('sha256').update(String(a)).digest(), y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!URL_ || !TOK || !PIN) return res.status(500).json({ error: 'setup', need: [!URL_ || !TOK ? 'Upstash Redis' : null, !PIN ? 'NEBU_PIN' : null].filter(Boolean) });
  try {
    const fails = Number(await redis(['GET', 'nebu:fails'])) || 0;
    if (fails >= 20) return res.status(429).json({ error: 'locked', msg: 'Too many wrong passwords. Try again in an hour.' });
    if (!same(req.headers['x-nebu-pin'] || '', PIN)) {
      await redis(['INCR', 'nebu:fails']); await redis(['EXPIRE', 'nebu:fails', 3600]);
      await new Promise(r => setTimeout(r, 800));
      return res.status(401).json({ error: 'pin' });
    }
    if (req.method === 'GET') {
      const w = await redis(['GET', 'nebu:wallet']);
      const months = (await redis(['SMEMBERS', 'nebu:months'])) || [];
      const vals = months.length ? await redis(['MGET', ...months.map(m => 'nebu:tx:' + m)]) : [];
      const tx = {};
      months.forEach((m, i) => { if (vals[i]) tx[m] = JSON.parse(vals[i]); });
      const at = await redis(['GET', 'nebu:at']);
      return res.status(200).json({ wallet: w ? JSON.parse(w) : null, tx, at: Number(at) || 0 });
    }
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
      if (body.wallet && typeof body.wallet === 'object') await redis(['SET', 'nebu:wallet', JSON.stringify(body.wallet)]);
      const months = body.months && typeof body.months === 'object' ? body.months : {};
      for (const m of Object.keys(months)) {
        if (!/^\d{4}-\d{2}$/.test(m) || !Array.isArray(months[m])) continue;
        await redis(['SET', 'nebu:tx:' + m, JSON.stringify(months[m])]);
        await redis(['SADD', 'nebu:months', m]);
      }
      const at = Date.now(); await redis(['SET', 'nebu:at', String(at)]);
      return res.status(200).json({ ok: true, at });
    }
    return res.status(405).json({ error: 'method' });
  } catch (e) {
    return res.status(500).json({ error: 'server', msg: String(e.message || e) });
  }
};
