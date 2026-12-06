// Enregistre (POST) ou supprime (DELETE) un abonnement push et la liste des trajets suivis.
const { redis, idOf, body, vapid, webpush, sameSite, rateLimit, validEndpoint } = require('./_lib');
const ATOM = '(origine|destination)( in \\(("[^"\\\\]{1,80}",?)+\\)|="[^"\\\\]{1,80}")';
const WOK = new RegExp('^' + ATOM + ' and ' + ATOM + '$');
const MAX_SUBS = 20000;
const clean = f => ({ a: String(f.a || '').slice(0, 80), b: String(f.b || '').slice(0, 80), w: String(f.w || '').slice(0, 600) });
module.exports = async (req, res) => {
  try {
    if (!sameSite(req)) return res.status(403).json({ error: 'forbidden' });
    if (await rateLimit(req, 'sub', 30, 3600)) { res.setHeader('Retry-After', '3600'); return res.status(429).json({ error: 'trop de requêtes' }); }
    const b = await body(req);
    const sub = b.sub;
    if (!sub || typeof sub.endpoint !== 'string' || !validEndpoint(sub.endpoint) || sub.endpoint.length > 1000) return res.status(400).json({ error: 'abonnement invalide' });
    const id = idOf(sub.endpoint);
    if (req.method === 'DELETE') { await redis('DEL', 's:' + id); await redis('SREM', 'subs', id); return res.status(200).json({ ok: true }); }
    if (req.method !== 'POST') return res.status(405).end();
    const follows = (Array.isArray(b.follows) ? b.follows : []).slice(0, 25).map(clean).filter(f => f.a && f.b && WOK.test(f.w));
    const raw = await redis('GET', 's:' + id);
    if (!raw && (await redis('SCARD', 'subs')) >= MAX_SUBS) return res.status(503).json({ error: 'complet' });
    const old = JSON.parse(raw || '{}');
    const rec = { sub: { endpoint: sub.endpoint, keys: { p256dh: String(sub.keys && sub.keys.p256dh || '').slice(0, 200), auth: String(sub.keys && sub.keys.auth || '').slice(0, 100) } }, follows, seen: old.seen || {}, at: Date.now() };
    await redis('SET', 's:' + id, JSON.stringify(rec));
    await redis('SADD', 'subs', id);
    let welcome = false;
    if (b.welcome) { try { await vapid(); await webpush.sendNotification(rec.sub, JSON.stringify({ title: 'Alertes MAX+ activées', body: follows.length ? `On surveille ${follows.length} trajet${follows.length > 1 ? 's' : ''} chaque matin.` : 'Suis un trajet pour recevoir des alertes.', url: '/#suivis' }), { TTL: 3600 }); welcome = true; } catch (e) { welcome = e.statusCode || e.message; } }
    res.status(200).json({ ok: true, follows: follows.length, welcome });
  } catch (e) { res.status(500).json({ error: e.message }); }
};
