// Chaque matin : photo des places MAX de tous les trains (30 jours) et apprentissage
// « à combien de jours du départ ce train perd ses places MAX ». Rien de nominatif n'est stocké.
// Base Upstash :
//   snap      = trains qui avaient du MAX à 0 € lors de la photo précédente (gzip + base64) + date
//   hist      = hash « ORIGINE|DESTINATION » → {train_no: [J-x où il s'est épuisé | 'S' encore du MAX le matin du départ]}
const zlib = require('zlib');
const { redis } = require('./_lib');
const SRC = 'https://data.sncf.com/api/explore/v2.1/catalog/datasets/tgvmax/';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
const addD = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const lead = (d, t) => Math.round((new Date(d + 'T12:00:00Z') - new Date(t + 'T12:00:00Z')) / 864e5);
const KEEP = 12;

async function day(d) {
  const q = new URLSearchParams({ select: 'date,train_no,origine,destination,od_happy_card', refine: 'date:' + d });
  for (let i = 0; i < 3; i++) {
    try { const r = await fetch(SRC + 'exports/json?' + q); if (r.ok) return await r.json(); } catch (e) {}
    await new Promise(ok => setTimeout(ok, 800 * (i + 1)));
  }
  throw new Error('source indisponible ' + d);
}

module.exports = async (req, res) => {
  const T = today();
  try {
    if (!(await redis('SET', 'snaplock:' + T, String(Date.now()), 'NX', 'EX', 108000))) return res.status(200).json({ ok: true, skipped: 'déjà fait aujourd’hui' });
    // 1. Photo du jour : état MAX de chaque train (un train qui apparaît sur plusieurs lignes : OUI l'emporte)
    const dates = Array.from({ length: 32 }, (_, i) => addD(T, i));
    const cur = new Map();
    for (let i = 0; i < dates.length; i += 8) {
      const parts = await Promise.all(dates.slice(i, i + 8).map(d => day(d).catch(() => [])));
      for (const rows of parts) for (const r of rows) {
        if (!r.train_no || r.origine === r.destination) continue;
        const k = `${String(r.date).slice(0, 10)}|${r.train_no}|${r.origine}|${r.destination}`;
        if (r.od_happy_card === 'OUI') cur.set(k, 1); else if (!cur.has(k)) cur.set(k, 0);
      }
    }
    if (cur.size < 1000) throw new Error('photo incomplète (' + cur.size + ' trains)');
    let maxDate = ''; for (const k of cur.keys()) { const d = k.slice(0, 10); if (d > maxDate) maxDate = d; }

    // 2. Comparaison avec la photo précédente
    const prevRaw = await redis('GET', 'snap');
    let prev = null, prevDay = null, prevMax = null;
    if (prevRaw) { const p = JSON.parse(prevRaw); prevDay = p.d; prevMax = p.m || null; prev = new Set(zlib.gunzipSync(Buffer.from(p.z, 'base64')).toString().split('\n')); prev.delete(''); }
    const ev = new Map(); // "O|D" -> [[train, val]]
    const add = (k, v) => { const [, t, o, d] = k.split('|'); const f = o + '|' + d; if (!ev.has(f)) ev.set(f, []); ev.get(f).push([t, v]); };
    let flips = 0, kept = 0, opened = 0;
    if (prev && prevDay && prevDay < T && lead(T, prevDay) <= 3) {
      for (const [k, v] of cur) {
        const d = k.slice(0, 10), L = lead(d, T);
        if (v === 0 && prev.has(k)) { add(k, L); flips++; }                       // a perdu ses places MAX depuis hier
        else if (v === 0 && prevMax && d > prevMax) { add(k, L); opened++; }      // déjà épuisé dès l'ouverture des ventes
      }
      for (const k of prev) { const d = k.slice(0, 10); if (d < T && d >= prevDay) { add(k, 'S'); kept++; } } // parti avec encore du MAX
    }
    // 3. Mise à jour de l'historique, uniquement pour les trajets concernés
    const fields = [...ev.keys()];
    for (let i = 0; i < fields.length; i += 200) {
      const fs = fields.slice(i, i + 200);
      const olds = (await redis('HMGET', 'hist', ...fs)) || [];
      const args = [];
      fs.forEach((f, j) => {
        const h = olds[j] ? JSON.parse(olds[j]) : {};
        for (const [t, v] of ev.get(f)) { const a = h[t] || (h[t] = []); a.push(v); if (a.length > KEEP) a.splice(0, a.length - KEEP); }
        args.push(f, JSON.stringify(h));
      });
      if (args.length) await redis('HSET', 'hist', ...args);
    }
    // 4. Nouvelle photo
    const oui = [...cur].filter(([, v]) => v === 1).map(([k]) => k).join('\n');
    await redis('SET', 'snap', JSON.stringify({ d: T, m: maxDate, z: zlib.gzipSync(oui, { level: 9 }).toString('base64') }));
    await redis('SET', 'snapinfo', JSON.stringify({ d: T, trains: cur.size, oui: oui.split('\n').length, flips, kept, opened, since: (JSON.parse((await redis('GET', 'snapinfo')) || '{}').since) || T }));
    res.status(200).json({ ok: true, day: T, trains: cur.size, flips, kept, opened, routes: fields.length, first: !prev });
  } catch (e) {
    await redis('DEL', 'snaplock:' + T).catch(() => {});
    res.status(500).json({ error: e.message });
  }
};
