// Tous les matins (après la mise à jour SNCF) : cherche les nouvelles places sur les trajets suivis et envoie une notification.
const { redis, vapid, webpush } = require('./_lib');
const API = 'https://data.sncf.com/api/explore/v2.1/catalog/datasets/tgvmax/exports/json?';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
const tc = s => String(s).replace(/\s*\((intramuros|toutes gares)\)/i, '').toLowerCase().replace(/(^|[\s\-'(])([a-zà-ÿ])/g, (m, a, b) => a + b.toUpperCase()).replace(/\bTgv\b/g, 'TGV');
module.exports = async (req, res) => {
  if (process.env.CRON_SECRET && req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) return res.status(401).end();
  try {
    // Verrou : une seule vérification par jour, même si quelqu'un appelle l'URL à la main.
    if (!(await redis('SET', 'cronlock:' + today(), String(Date.now()), 'NX', 'EX', 108000))) return res.status(200).json({ ok: true, skipped: 'déjà fait aujourd’hui' });
    await vapid();
    const T = today(); const ids = (await redis('SMEMBERS', 'subs')) || [];
    const cache = new Map(); let sent = 0, gone = 0;
    for (const id of ids) {
      const rec = JSON.parse((await redis('GET', 's:' + id)) || 'null');
      if (!rec) { await redis('SREM', 'subs', id); continue; }
      const news = [];
      for (const f of rec.follows || []) {
        const q = new URLSearchParams({ select: 'date,train_no,heure_depart', where: f.w, refine: 'od_happy_card:OUI' });
        let rows = cache.get(f.w);
        if (!rows) { try { rows = await (await fetch(API + q)).json(); } catch (e) { rows = []; } if (!Array.isArray(rows)) rows = []; cache.set(f.w, rows); }
        const cur = rows.filter(r => r.date >= T).map(r => r.date + '|' + r.train_no + '|' + r.heure_depart);
        const k = f.a + '>' + f.b, prev = rec.seen[k];
        const fresh = prev ? cur.filter(x => !prev.includes(x)) : [];
        rec.seen[k] = cur.slice(0, 400);
        if (fresh.length) {
          const first = fresh.sort()[0].split('|');
          news.push({ f, n: fresh.length, date: first[0], h: first[2] });
        }
      }
      await redis('SET', 's:' + id, JSON.stringify(rec));
      if (!news.length) continue;
      const tot = news.reduce((s, x) => s + x.n, 0), x = news[0];
      const title = tot > 1 ? `${tot} nouvelles places à 0 €` : 'Nouvelle place à 0 €';
      const body = news.slice(0, 3).map(z => `${tc(z.f.a)} → ${tc(z.f.b)} : ${z.n} train${z.n > 1 ? 's' : ''}`).join('\n');
      const url = '/#explore?' + new URLSearchParams({ o: x.f.a, d: x.f.b, j: x.date });
      try { await webpush.sendNotification(rec.sub, JSON.stringify({ title, body, url }), { TTL: 6 * 3600 }); sent++; }
      catch (e) { if (e.statusCode === 404 || e.statusCode === 410) { await redis('DEL', 's:' + id); await redis('SREM', 'subs', id); gone++; } }
    }
    res.status(200).json({ ok: true, subs: ids.length, sent, gone });
  } catch (e) { res.status(500).json({ error: e.message }); }
};
