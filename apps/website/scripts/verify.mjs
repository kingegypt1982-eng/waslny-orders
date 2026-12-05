/* Build-time verification for the Waslny Orders landing page.
 * Fails the Railway build when a required file is missing, when an i18n key
 * used in the markup has no translation, or when the page pulls a resource
 * from an external origin (the site must stay fully self-hosted).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PLACEHOLDER = 'https://waslny-orders.up.railway.app';

const REQUIRED = [
  'index.html', 'privacy.html', 'terms.html', 'delete-account.html', '404.html',
  'styles.css', 'main.js', 'server.mjs', 'package.json', 'railway.json',
  'robots.txt', 'sitemap.xml', 'site.webmanifest',
  'assets/img/logo.png', 'assets/img/hero-480.jpg', 'assets/img/hero-916.jpg',
  'assets/img/og-image.jpg', 'assets/img/favicon.ico', 'assets/img/favicon-32.png',
  'assets/img/apple-touch.png', 'assets/img/icon-192.png', 'assets/img/icon-512.png'
];

const PAGES = ['index.html', 'privacy.html', 'terms.html', 'delete-account.html', '404.html'];

const errors = [];
const warnings = [];

for (const file of REQUIRED) {
  if (!fs.existsSync(path.join(ROOT, file))) errors.push(`missing required file: ${file}`);
}

/* ---------------------------- i18n coverage ----------------------------- */
const dictSource = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const dictKeys = new Set();
for (const line of dictSource.split('\n')) {
  const m = line.match(/^ {6}'([a-zA-Z0-9._]+)':\s*'/);
  if (m) dictKeys.add(m[1]);
}

const usedKeys = new Set();
const htmlSources = new Map();
for (const page of PAGES) {
  const file = path.join(ROOT, page);
  if (!fs.existsSync(file)) continue;
  const html = fs.readFileSync(file, 'utf8');
  htmlSources.set(page, html);

  for (const m of html.matchAll(/data-i18n="([^"]+)"/g)) usedKeys.add(m[1]);
  for (const m of html.matchAll(/data-i18n-attr="([^"]+)"/g)) {
    const parts = m[1].trim().split(/\s+/);
    usedKeys.add(parts.slice(1).join(' '));
  }
}

for (const key of usedKeys) {
  if (!dictKeys.has(key)) errors.push(`i18n key used in markup but missing from main.js: ${key}`);
}
for (const key of dictKeys) {
  if (!usedKeys.has(key) && key !== 'a11y.closeMenu' && key !== 'toast.coming') {
    warnings.push(`i18n key defined but never used: ${key}`);
  }
}

/* --------------------- self-hosted / no external CDN -------------------- */
for (const [page, html] of htmlSources) {
  for (const m of html.matchAll(/\ssrc="(https?:\/\/[^"]+)"/g)) {
    errors.push(`${page}: external asset ${m[1]}`);
  }
  for (const m of html.matchAll(/\shref="(https?:\/\/[^"]+)"/g)) {
    const url = m[1];
    if (url !== PLACEHOLDER && !url.startsWith(`${PLACEHOLDER}/`)) {
      errors.push(`${page}: external link ${url}`);
    }
  }

  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  for (const m of html.matchAll(/\shref="#([^"]+)"/g)) {
    if (!ids.has(m[1])) errors.push(`${page}: missing anchor #${m[1]}`);
  }
  for (const m of html.matchAll(/\shref="([^"#]+\.html)(?:#[^"]*)?"/g)) {
    if (/^https?:\/\//i.test(m[1])) continue;
    if (!fs.existsSync(path.join(ROOT, m[1]))) {
      errors.push(`${page}: missing internal page ${m[1]}`);
    }
  }
}

/* -------------------- secret and database URI scan ---------------------- */
for (const file of fs.readdirSync(ROOT, { withFileTypes: true })) {
  if (file.isDirectory()) continue;
  const full = path.join(ROOT, file.name);
  if (!fs.existsSync(full)) continue;
  let text;
  try { text = fs.readFileSync(full, 'utf8'); } catch { continue; }
  if (/postgres(?:ql)?:\/\/[^\s"']+/i.test(text) || /mongodb(?:\+srv)?:\/\/[^\s"']+/i.test(text)) {
    errors.push(`${file.name}: database URI found`);
  }
  if (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(text)) {
    errors.push(`${file.name}: private key found`);
  }
  if (/(?:api[_-]?key|client[_-]?secret|access[_-]?token)\s*[:=]\s*['"]?[A-Za-z0-9_-]{16,}/i.test(text)) {
    errors.push(`${file.name}: possible secret found`);
  }
}

/* -------------------------------- sitemap -------------------------------- */
const sitemap = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
for (const page of ['index.html', 'privacy.html', 'terms.html', 'delete-account.html']) {
  const loc = page === 'index.html' ? '/' : `/${page}`;
  if (!sitemap.includes(`${PLACEHOLDER}${loc}`)) {
    errors.push(`sitemap.xml is missing ${loc}`);
  }
}

/* --------------------------------- report -------------------------------- */
const totalBytes = REQUIRED
  .filter((f) => fs.existsSync(path.join(ROOT, f)))
  .reduce((sum, f) => sum + fs.statSync(path.join(ROOT, f)).size, 0);

console.log(`Waslny Orders website — verified ${REQUIRED.length} files, ${(totalBytes / 1024).toFixed(1)} KB total`);
console.log(`  i18n: ${dictKeys.size} keys defined, ${usedKeys.size} used in markup`);

if (warnings.length) {
  console.log('\nWarnings:');
  warnings.forEach((w) => console.log(`  ! ${w}`));
}

if (errors.length) {
  console.error('\nErrors:');
  errors.forEach((e) => console.error(`  x ${e}`));
  process.exit(1);
}

console.log('\nOK — the site is complete, self-hosted and fully translated.');
