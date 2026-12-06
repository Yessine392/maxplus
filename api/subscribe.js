// Enregistre (POST) ou supprime (DELETE) un abonnement push et la liste des trajets suivis.
const { redis, idOf, body, vapid, webpush } = require('./_lib');
const clean = f => ({ a: String(f.a || '').slice(0, 80), b: String(f.b || '').slice(0, 80), w: String(f.w || '').slice(0, 600) });
module.exports = async (req, res) => {
  try {
    const b = await body(req);
    const sub = b.sub;
    if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint)) return res.status(400).json({ error: 'abonnement invalide' });
    const id = idOf(sub.endpoint);
    if (req.method === 'DELETE') { await redis('DEL', 's:' + id); await redis('SREM', 'subs', id); return res.status(200).json({ ok: true }); }
    if (req.method !== 'POST') return res.status(405).end();
    const follows = (Array.isArray(b.follows) ? b.follows : []).slice(0, 25).map(clean).filter(f => f.a && f.b && f.w);
    const old = JSON.parse((await redis('GET', 's:' + id)) || '{}');
    const rec = { sub: { endpoint: sub.endpoint, keys: sub.keys }, follows, seen: old.seen || {}, at: Date.now() };
    await redis('SET', 's:' + id, JSON.stringify(rec));
    await redis('SADD', 'subs', id);
    let welcome = false;
    if (b.welcome) { try { await vapid(); await webpush.sendNotification(rec.sub, JSON.stringify({ title: 'Alertes MAX+ activées', body: follows.length ? `On surveille ${follows.length} trajet${follows.length > 1 ? 's' : ''} chaque matin.` : 'Suis un trajet pour recevoir des alertes.', url: '/#suivis' }), { TTL: 3600 }); welcome = true; } catch (e) { welcome = e.statusCode || e.message; } }
    res.status(200).json({ ok: true, follows: follows.length, welcome });
  } catch (e) { res.status(500).json({ error: e.message }); }
};
