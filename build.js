// Construction du site publié (dossier public/) : code JavaScript obfusqué, HTML/CSS minifiés,
// politique de sécurité (CSP) avec empreintes des scripts. Les sources lisibles restent dans le dépôt privé.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const JO = require('javascript-obfuscator');
const { minify } = require('html-minifier-terser');

const ROOT = __dirname, OUT = path.join(ROOT, 'public');
const SKIP = new Set(['public', 'api', 'node_modules', '.git', '.vercel', 'build.js', 'package.json', 'package-lock.json', 'vercel.json', 'README.md', '.gitignore']);
// Domaines où le code accepte de tourner (une copie hébergée ailleurs ne fonctionne pas).
const DOMAINS = (process.env.MAXPLUS_DOMAINS || 'maxplus-psi.vercel.app').split(',').map(s => s.trim()).filter(Boolean);

const OBF = {
  compact: true,
  identifierNamesGenerator: 'hexadecimal',
  renameGlobals: false,
  stringArray: true,
  stringArrayThreshold: 0.75,
  stringArrayEncoding: ['base64'],
  stringArrayRotate: true,
  stringArrayShuffle: true,
  stringArrayWrappersCount: 2,
  controlFlowFlattening: true,
  controlFlowFlatteningThreshold: 0.15,
  deadCodeInjection: false,
  selfDefending: false,
  splitStrings: false,
  transformObjectKeys: false,
  unicodeEscapeSequence: false,
  domainLock: DOMAINS,
  domainLockRedirectUrl: 'https://maxplus-psi.vercel.app/',
  sourceMap: false,
};

const CSP = hashes => [
  "default-src 'self'",
  `script-src 'self' ${hashes.map(h => `'sha256-${h}'`).join(' ')} https://cdnjs.cloudflare.com`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://tile.openstreetmap.org https://cdnjs.cloudflare.com",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (src === ROOT && (SKIP.has(e.name) || e.name.startsWith('.'))) continue;
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
  }
}

const SCRIPT = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi;
const isCode = attrs => !/\bsrc=/i.test(attrs || '') && !/type=["']?application\/(ld\+)?json/i.test(attrs || '');

async function processHtml(file) {
  let html = fs.readFileSync(file, 'utf8');
  html = html.replace(SCRIPT, (m, attrs, code) => {
    if (!isCode(attrs) || !code.trim()) return m;
    const ob = JO.obfuscate(code, OBF).getObfuscatedCode();
    return `<script${attrs || ''}>${ob}</script>`;
  });
  html = await minify(html, {
    collapseWhitespace: true, conservativeCollapse: true, removeComments: true,
    minifyCSS: true, minifyJS: false, keepClosingSlash: true, decodeEntities: false,
  });
  const hashes = [];
  html.replace(SCRIPT, (m, attrs, code) => { if (isCode(attrs) && code.trim()) hashes.push(crypto.createHash('sha256').update(code, 'utf8').digest('base64')); return m; });
  const meta = `<meta http-equiv="Content-Security-Policy" content="${CSP(hashes)}">`;
  html = html.replace(/<head([^>]*)>/i, `<head$1>${meta}`);
  fs.writeFileSync(file, html);
  return hashes.length;
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (p.endsWith('.html')) out.push(p);
  }
  return out;
}

(async () => {
  const t0 = Date.now();
  fs.rmSync(OUT, { recursive: true, force: true });
  copyDir(ROOT, OUT);
  // Service worker : minifié et obfusqué aussi (sans verrou de domaine : il tourne hors page).
  const swp = path.join(OUT, 'sw.js');
  fs.writeFileSync(swp, JO.obfuscate(fs.readFileSync(swp, 'utf8'), { ...OBF, domainLock: [], controlFlowFlattening: false }).getObfuscatedCode());
  const files = walk(OUT);
  let n = 0;
  for (const f of files) n += await processHtml(f);
  console.log(`build ok : ${files.length} pages, ${n} scripts protégés, domaines ${DOMAINS.join(', ')}, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
})().catch(e => { console.error(e); process.exit(1); });
