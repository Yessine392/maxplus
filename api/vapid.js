const { vapid } = require('./_lib');
module.exports = async (req, res) => {
  try { const k = await vapid(); res.setHeader('Cache-Control', 'no-store'); res.status(200).json({ publicKey: k.publicKey }); }
  catch (e) { res.status(500).json({ error: e.message }); }
};
