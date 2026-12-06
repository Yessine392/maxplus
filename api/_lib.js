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
const HOSTS = /^(maxplus-psi\.vercel\.app|maxplus[a-z0-9-]*-yessine-s-projects\.vercel\.app|localhost(:\d+)?)$/;
// Refuse les appels qui ne viennent pas de l'app elle-même (autres sites, scripts basiques).
function sameSite(req) {
  const sfs = req.headers['sec-fetch-site'];
  if (sfs) return sfs === 'same-origin';
  const ref = req.headers.origin || req.headers.referer || '';
  try { return HOSTS.test(new URL(ref).host); } catch (e) { return false; }
}
const ipOf = req => String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'x';
// Limite de débit partagée (Upstash) : max n appels par fenêtre de sec secondes et par IP.
async function rateLimit(req, name, n, sec) {
  const k = 'rl:' + name + ':' + idOf(ipOf(req));
  const c = await redis('INCR', k);
  if (c === 1) await redis('EXPIRE', k, sec);
  return c > n;
}
// Seuls les vrais services de notification des navigateurs sont acceptés (évite d'utiliser le serveur comme relais).
const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|android\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/;
const validEndpoint = e => { try { const u = new URL(e); return u.protocol === 'https:' && PUSH_HOSTS.test(u.hostname); } catch (x) { return false; } };
module.exports = { redis, vapid, idOf, body, webpush, sameSite, ipOf, rateLimit, validEndpoint };
