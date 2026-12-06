// Outils partagés : Redis Upstash (REST) et clés VAPID stockées dans la base.
const webpush = require('web-push');
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
async function redis(...cmd) {
  if (!URL_ || !TOKEN) throw new Error('Base Upstash non configurée');
  const r = await fetch(URL_, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}
async function vapid() {
  let v = await redis('GET', 'vapid');
  if (!v) {
    const k = webpush.generateVAPIDKeys();
    await redis('SET', 'vapid', JSON.stringify(k), 'NX');
    v = await redis('GET', 'vapid');
  }
  const k = JSON.parse(v);
  webpush.setVapidDetails('https://maxplus-psi.vercel.app', k.publicKey, k.privateKey);
  return k;
}
const idOf = endpoint => require('crypto').createHash('sha256').update(String(endpoint)).digest('hex').slice(0, 24);
async function body(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  let s = ''; for await (const c of req) s += c; return JSON.parse(s || '{}');
}
module.exports = { redis, vapid, idOf, body, webpush };
