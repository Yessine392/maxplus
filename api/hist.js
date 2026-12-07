// Historique d'épuisement des places MAX pour quelques trajets : GET /api/hist?od=ORIGINE|DESTINATION (12 max)
const { redis, sameSite, ipOf } = require('./_lib');
const HITS = new Map();
module.exports = async (req, res) => {
  res.setHeader('X-Robots-Tag', 'noindex');
  if (req.method !== 'GET') return res.status(405).end();
  if (!sameSite(req)) return res.status(403).json({ error: 'forbidden' });
  const ip = ipOf(req), now = Date.now(); let h = HITS.get(ip);
  if (!h || now - h.t > 60e3) HITS.set(ip, h = { t: now, n: 0 });
  if (HITS.size > 5000) HITS.clear();
  if (++h.n > 60) return res.status(429).json({ error: 'trop de requêtes' });
  const ods = [...new Set(new URL(req.url, 'http://x').searchParams.getAll('od'))].filter(s => s.length < 200 && s.includes('|')).slice(0, 12);
  try {
    const info = JSON.parse((await redis('GET', 'snapinfo')) || 'null');
    const vals = ods.length ? (await redis('HMGET', 'hist', ...ods)) || [] : [];
    const out = {}; ods.forEach((f, i) => { if (vals[i]) out[f] = JSON.parse(vals[i]); });
    res.setHeader('Cache-Control', 'private, max-age=1800');
    res.status(200).json({ since: info && info.since, day: info && info.d, h: out });
  } catch (e) { res.status(500).json({ error: e.message }); }
};
