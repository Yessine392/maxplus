// Proxy des données MAX+ : le navigateur ne parle qu'à ce serveur, jamais directement à la source.
// Seules les requêtes dont l'app a besoin passent ; limite de débit par IP ; cache en mémoire.
const zlib = require('zlib');
const SRC = 'https://data.sncf.com/api/explore/v2.1/catalog/datasets/';
const PATHS = new Set(['tgvmax', 'tgvmax/exports/json', 'tgvmax/records', 'gares-de-voyageurs/exports/json']);
const PARAMS = new Set(['select', 'where', 'refine', 'group_by', 'order_by', 'limit', 'offset', 'timezone']);
const HOSTS = /^(maxplus-psi\.vercel\.app|maxplus[a-z0-9-]*-yessine-s-projects\.vercel\.app|localhost(:\d+)?)$/;
let BYTES = 0;
const CACHE = new Map(), MAXC = 400, MAXB = 120e6, TTL = 20 * 60e3;
const HITS = new Map(), WIN = 60e3, MAXH = 150;

function ipOf(req) { return String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'x'; }
function limited(ip) {
  const now = Date.now(); let h = HITS.get(ip);
  if (!h || now - h.t > WIN) { h = { t: now, n: 0 }; HITS.set(ip, h); }
  if (HITS.size > 5000) for (const [k, v] of HITS) if (now - v.t > WIN) HITS.delete(k);
  return ++h.n > MAXH;
}
function sameSite(req) {
  const sfs = req.headers['sec-fetch-site'];
  if (sfs) return sfs === 'same-origin';
  const ref = req.headers.origin || req.headers.referer || '';
  try { return HOSTS.test(new URL(ref).host); } catch (e) { return false; }
}

module.exports = async (req, res) => {
  res.setHeader('X-Robots-Tag', 'noindex');
  if (req.method !== 'GET') return res.status(405).end();
  if (!sameSite(req)) return res.status(403).json({ error: 'forbidden' });
  if (limited(ipOf(req))) { res.setHeader('Retry-After', '60'); return res.status(429).json({ error: 'trop de requêtes' }); }
  const u = new URL(req.url, 'http://x');
  const path = String(u.searchParams.get('path') || u.pathname.replace(/^\/(api\/)?d\/?/, '')).replace(/^\/+|\/+$/g, '');
  if (!PATHS.has(path)) return res.status(404).json({ error: 'not found' });
  const q = new URLSearchParams();
  for (const [k, v] of u.searchParams) {
    if (k === 'path') continue;
    if (!PARAMS.has(k) || v.length > 1500) return res.status(400).json({ error: 'bad request' });
    q.append(k, v);
  }
  if (path.startsWith('gares-de-voyageurs') && q.get('select') !== 'nom,position_geographique') return res.status(400).json({ error: 'bad request' });
  const key = path + '?' + q.toString();
  const now = Date.now(), c = CACHE.get(key);
  let out;
  if (c && now - c.t < TTL) out = c;
  else {
    try {
      const r = await fetch(SRC + key, { headers: { Accept: 'application/json' } });
      const b = Buffer.from(await r.arrayBuffer());
      out = { t: now, s: r.status, z: r.ok ? zlib.gzipSync(b, { level: 6 }) : null };
      // Source saturée ou en panne : on sert la dernière réponse connue plutôt qu'une erreur.
      if (!r.ok && c) { out = c; res.setHeader('X-Stale', '1'); }
      if (r.ok) { const old = CACHE.get(key); if (old) { BYTES -= old.z.length; CACHE.delete(key); } CACHE.set(key, out); BYTES += out.z.length; while (CACHE.size > MAXC || BYTES > MAXB) { const [k0, v0] = CACHE.entries().next().value; CACHE.delete(k0); BYTES -= v0.z.length; } }
    } catch (e) {
      if (c) out = c; else return res.status(502).json({ error: 'source indisponible' });
    }
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', out.s === 200 ? 'private, max-age=600' : 'no-store');
  res.setHeader('Vary', 'Accept-Encoding');
  if (out.s !== 200) return res.status(502).send(JSON.stringify({ error: 'source ' + out.s }));
  if (out.z && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) { res.setHeader('Content-Encoding', 'gzip'); return res.status(200).end(out.z); }
  res.status(200).end(zlib.gunzipSync(out.z));
};
