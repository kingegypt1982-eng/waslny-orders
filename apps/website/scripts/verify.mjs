/* Build-time verification for the Waslny Orders landing page.
 * Fails the Railway build when a required file is missing, when an i18n key
 * used in the markup has no translation, or when the page pulls a resource
 * from an external origin (the site must stay fully self-hosted).
 */
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { DOWNLOAD_QR_URL } from './qr-target.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PLACEHOLDER = 'https://waslny-orders.up.railway.app';
const SITE_URL = (process.env.SITE_URL || PLACEHOLDER).replace(/\/+$/, '');
const QR_PATH = path.join(ROOT, 'assets', 'qr-download.svg');
const PROMO_VIDEO_URL = 'https://nqgfnwsildzmzoadwhii.supabase.co/storage/v1/object/public/media/promo.mp4';
const SCREEN_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

fs.mkdirSync(path.dirname(QR_PATH), { recursive: true });
fs.writeFileSync(QR_PATH, await QRCode.toString(DOWNLOAD_QR_URL, {
  type: 'svg',
  errorCorrectionLevel: 'Q',
  margin: 2,
  color: { dark: '#071B2D', light: '#FFFFFF' },
}));

const REQUIRED = [
  'index.html', 'privacy.html', 'terms.html', 'delete-account.html', 'links.html', '404.html',
  'styles.css', 'main.js', 'server.mjs', 'package.json', 'railway.json',
  'robots.txt', 'sitemap.xml', 'site.webmanifest',
  'assets/img/logo.png', 'assets/img/hero-480.jpg', 'assets/img/hero-916.jpg',
  'assets/img/og-image.jpg', 'assets/img/favicon.ico', 'assets/img/favicon-32.png',
  'assets/qr-download.svg',
  'assets/img/apple-touch.png', 'assets/img/icon-192.png', 'assets/img/icon-512.png',
  'assets/brand/avatar-square.svg', 'assets/brand/avatar-1080.png',
  'assets/brand/facebook-cover-820x312.png', 'assets/brand/post-1080x1080.png',
  'assets/media/poster.jpg'
];

const PAGES = ['index.html', 'privacy.html', 'terms.html', 'delete-account.html', 'links.html', '404.html'];

const CLEAN_URLS = {
  '/privacy': 'privacy.html',
  '/terms': 'terms.html',
  '/delete-account': 'delete-account.html',
  '/links': 'links.html',
};

const errors = [];
const warnings = [];

for (const file of REQUIRED) {
  if (!fs.existsSync(path.join(ROOT, file))) errors.push(`missing required file: ${file}`);
}

const screensDir = path.join(ROOT, 'assets', 'screens');
const screenFiles = fs.existsSync(screensDir)
  ? fs.readdirSync(screensDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && SCREEN_EXTS.has(path.extname(entry.name).toLowerCase()))
  : [];
if (!screenFiles.length) errors.push('assets/screens must contain at least one screenshot');

/* ---------------------------- i18n coverage ----------------------------- */
const dictSource = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const dictKeys = new Set();
const languageKeys = { ar: new Set(), en: new Set() };
for (const line of dictSource.split('\n')) {
  const m = line.match(/^ {6}'([a-zA-Z0-9._]+)':\s*'/);
  if (m) dictKeys.add(m[1]);
}
for (const language of ['ar', 'en']) {
  const block = dictSource.match(new RegExp(`${language}: \\{([\\s\\S]*?)\\n    \\}${language === 'ar' ? ',\\n\\n    en:' : '\\n  };'}`));
  if (!block) {
    errors.push(`missing ${language} translation dictionary`);
    continue;
  }
  for (const match of block[1].matchAll(/^\s{6}'([a-zA-Z0-9._]+)':\s*'/gm)) {
    languageKeys[language].add(match[1]);
  }
}
const runtimeKeys = [
  'download.errorTitle', 'download.errorDesc', 'download.errorHome',
  'screens.eyebrow', 'screens.title', 'screens.imageAlt',
  'video.eyebrow', 'video.title', 'video.desc', 'video.aria', 'video.fallback',
  'qr.note', 'qr.alternateText',
  'lead.sending', 'lead.success', 'lead.errorValidation', 'lead.errorRate',
  'lead.errorNetwork', 'lead.errorGeneric',
];
for (const language of ['ar', 'en']) {
  for (const key of runtimeKeys) {
    if (!languageKeys[language].has(key)) errors.push(`${language}: missing runtime translation ${key}`);
  }
}
const faqKeys = [
  'faq.eyebrow', 'faq.title', 'faq.desc',
  ...Array.from({ length: 7 }, (_, index) => [`faq.q${index + 1}`, `faq.a${index + 1}`]).flat(),
  'faq.deleteLink',
];
for (const language of ['ar', 'en']) {
  for (const key of faqKeys) {
    if (!languageKeys[language].has(key)) errors.push(`${language}: missing FAQ translation ${key}`);
  }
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
  if (!usedKeys.has(key) && key !== 'a11y.closeMenu' && key !== 'toast.coming' && !runtimeKeys.includes(key)) {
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
    if (/^https?:\/\//i.test(m[1]) || m[1].startsWith('{{SITE_URL}}')) continue;
    if (!fs.existsSync(path.join(ROOT, m[1]))) {
      errors.push(`${page}: missing internal page ${m[1]}`);
    }
  }
  for (const m of html.matchAll(/\shref="(\/[a-z-]+)(?:[?"#][^"]*)?"/g)) {
    if (CLEAN_URLS[m[1]] && !fs.existsSync(path.join(ROOT, CLEAN_URLS[m[1]]))) {
      errors.push(`${page}: missing clean-URL target ${m[1]}`);
    }
  }
  if (/\sstyle\s*=/.test(html)) errors.push(`${page}: inline style attribute prevents strict CSP`);
}

const homeHtml = htmlSources.get('index.html') || '';
if (!homeHtml.includes('id="faq"')) errors.push('index.html is missing the FAQ section');
for (const placeholder of ['{{SCREENSHOTS_JSON}}', '{{PROMO_VIDEO_JSON}}']) {
  if (!homeHtml.includes(placeholder)) errors.push(`index.html is missing the ${placeholder} injection point`);
}
for (const [page, html] of htmlSources) {
  if (/<script(?![^>]*\bsrc=)(?![^>]*type="application\/ld\+json")(?![^>]*type="application\/json")/i.test(html)) {
    errors.push(`${page} contains an executable inline script`);
  }
}
for (const page of ['index.html', 'links.html', 'privacy.html', 'terms.html', 'delete-account.html']) {
  const html = htmlSources.get(page) || '';
  if (!/<script[^>]*id="siteConfig"[^>]*type="application\/json"[^>]*nonce="\{\{CSP_NONCE\}\}"[^>]*>\{\{SITE_CONFIG_JSON\}\}<\/script>/.test(html)) {
    errors.push(`${page}: missing nonce-protected siteConfig JSON script`);
  }
}
if (!/data-lead-type="COURIER"/.test(homeHtml)) {
  errors.push('index.html must keep the COURIER lead form');
}
if (/data-lead-type="CLIENT"/.test(homeHtml)) {
  errors.push('index.html must not contain a CLIENT lead form');
}
if ((homeHtml.match(/data-lead-form\b/g) || []).length !== 1) {
  errors.push('index.html must contain exactly one lead form');
}
if ((homeHtml.match(/name="honeypot"/g) || []).length !== 1) {
  errors.push('index.html lead form must contain a honeypot field');
}
if ((homeHtml.match(/name="consent"[^>]*required/g) || []).length !== 1) {
  errors.push('index.html lead form must require consent');
}
if ((homeHtml.match(/href="\/privacy"/g) || []).length < 1) {
  errors.push('index.html lead form must link to /privacy');
}
const jsonLdBlocks = [];
for (const match of homeHtml.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
  try {
    jsonLdBlocks.push(JSON.parse(match[1].trim()));
  } catch {
    errors.push('index.html contains invalid JSON-LD');
  }
}
const mobileJsonLd = jsonLdBlocks.find((schema) => schema['@type'] === 'MobileApplication');
if (!mobileJsonLd) errors.push('index.html is missing MobileApplication JSON-LD');
else if (mobileJsonLd.operatingSystem !== 'Android' || !mobileJsonLd.downloadUrl?.endsWith('/download')) {
  errors.push('MobileApplication JSON-LD must target Android and /download');
} else if ('offers' in mobileJsonLd || 'aggregateRating' in mobileJsonLd || 'review' in mobileJsonLd) {
  errors.push('MobileApplication JSON-LD contains unverified offer or review data');
}
const faqJsonLd = jsonLdBlocks.find((schema) => schema['@type'] === 'FAQPage');
if (!faqJsonLd || faqJsonLd.mainEntity?.length !== 7) errors.push('FAQPage JSON-LD must contain seven questions');
const qrSvg = fs.readFileSync(QR_PATH, 'utf8');
if (!qrSvg.includes('<svg')) errors.push('download QR is not a valid SVG');

/* -------------------- secret and database URI scan ---------------------- */
function walkFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules' || entry.name === '.git') return [];
    const full = path.join(directory, entry.name);
    return entry.isDirectory() ? walkFiles(full) : [full];
  });
}
for (const full of walkFiles(ROOT)) {
  if (!/\.(?:html|css|js|mjs|json|xml|txt|md|svg|example)$/.test(full)) continue;
  const file = path.relative(ROOT, full).replaceAll(path.sep, '/');
  let text;
  try { text = fs.readFileSync(full, 'utf8'); } catch { continue; }
  if (/postgres(?:ql)?:\/\/[^\s"']+/i.test(text) || /mongodb(?:\+srv)?:\/\/[^\s"']+/i.test(text)) {
    errors.push(`${file}: database URI found`);
  }
  if (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(text)) {
    errors.push(`${file}: private key found`);
  }
  if (/(?:api[_-]?key|client[_-]?secret|access[_-]?token)\s*[:=]\s*['"]?[A-Za-z0-9_-]{16,}/i.test(text)) {
    errors.push(`${file}: possible secret found`);
  }
}

/* -------------------------------- sitemap -------------------------------- */
const sitemap = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
for (const loc of ['/', '/privacy', '/terms', '/delete-account']) {
  if (!sitemap.includes(`{{SITE_URL}}${loc}<`)) {
    errors.push(`sitemap.xml is missing ${loc}`);
  }
}
for (const excluded of ['/links', '/download']) {
  if (sitemap.includes(`{{SITE_URL}}${excluded}<`)) {
    errors.push(`sitemap.xml must not list ${excluded}`);
  }
}
const robotsTxt = fs.readFileSync(path.join(ROOT, 'robots.txt'), 'utf8');
for (const excluded of ['/download', '/links']) {
  if (!new RegExp(`^Disallow: ${excluded}$`, 'm').test(robotsTxt)) {
    errors.push(`robots.txt must disallow ${excluded}`);
  }
}

/* ------------------------------ image sizes ------------------------------ */
function imageSize(file) {
  const buffer = fs.readFileSync(path.join(ROOT, file));
  if (buffer.toString('latin1', 1, 4) === 'PNG') {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  if (buffer[0] === 0xFF && buffer[1] === 0xD8) {
    let offset = 2;
    while (offset < buffer.length) {
      if (buffer[offset] !== 0xFF) { offset += 1; continue; }
      const marker = buffer[offset + 1];
      const length = buffer.readUInt16BE(offset + 2);
      if (marker >= 0xC0 && marker <= 0xC3) {
        return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
      }
      offset += 2 + length;
    }
  }
  return null;
}
const expectedSizes = {
  'assets/img/og-image.jpg': [1200, 630],
  'assets/brand/avatar-1080.png': [1080, 1080],
  'assets/brand/facebook-cover-820x312.png': [820, 312],
  'assets/brand/post-1080x1080.png': [1080, 1080],
};
for (const [file, [width, height]] of Object.entries(expectedSizes)) {
  const size = fs.existsSync(path.join(ROOT, file)) ? imageSize(file) : null;
  if (!size || size.width !== width || size.height !== height) {
    errors.push(`${file}: expected ${width}x${height}, got ${size ? `${size.width}x${size.height}` : 'unreadable'}`);
  }
}

/* ---------------------------- local HTTP tests -------------------------- */
function request(port, requestPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: requestPath, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function freePort() {
  const listener = net.createServer();
  await new Promise((resolve, reject) => listener.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = listener.address();
  await new Promise((resolve) => listener.close(resolve));
  return port;
}

async function startMockApi(status, downloadUrl) {
  const server = http.createServer((req, res) => {
    if (status !== 200) {
      res.writeHead(status).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ downloadUrl }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

async function startWebsite(mockApi, extraEnv = {}) {
  const port = await freePort();
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT,
    stdio: 'ignore',
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      SITE_URL: 'https://website-check.example',
      API_BASE_URL: mockApi.url,
      DOWNLOAD_ALLOWED_HOSTS: 'downloads.example.test',
      PROMO_VIDEO_URL,
      ...extraEnv,
    },
  });
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) throw new Error('website server exited before becoming ready');
    try {
      const health = await request(port, '/healthz');
      if (health.status === 200) return { child, port };
    } catch { /* wait for listen */ }
    await new Promise((resolve) => setTimeout(resolve, 75));
  }
  child.kill();
  throw new Error('website server did not start for HTTP verification');
}

function assertSecurityHeaders(response, label) {
  const required = [
    ['x-content-type-options', 'nosniff'],
    ['referrer-policy', 'strict-origin-when-cross-origin'],
    ['x-frame-options', 'DENY'],
    ['permissions-policy', 'camera=()'],
  ];
  for (const [name, value] of required) {
    if (!String(response.headers[name] || '').includes(value)) errors.push(`${label}: missing ${name}`);
  }
  const csp = response.headers['content-security-policy'] || '';
  if (!csp.includes("frame-ancestors 'none'") || csp.includes('unsafe-inline')) {
    errors.push(`${label}: CSP is missing strict frame policy or allows unsafe-inline`);
  }
  if ('server' in response.headers || 'x-powered-by' in response.headers) errors.push(`${label}: server-identifying header found`);
}

async function stopChild(child) {
  if (child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill();
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 1500))]);
}

function jsonScript(html, id) {
  const match = html.match(new RegExp(`<script id="${id}"[^>]*>([\\s\\S]*?)<\\/script>`));
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

async function runHttpTests() {
  let mock;
  let website;
  let noQrWebsite;
  let failingMock;
  let failingWebsite;
  try {
    mock = await startMockApi(200, 'https://downloads.example.test/waslny.apk');
    website = await startWebsite(mock);
    const home = await request(website.port, '/', { 'accept-encoding': 'br' });
    if (home.status !== 200 || home.headers['cache-control'] !== 'no-cache') errors.push('GET /: expected 200 and no-cache');
    if (home.headers['content-encoding'] !== 'br') errors.push('GET /: Brotli compression missing');
    assertSecurityHeaders(home, 'GET /');

    const homePlain = await request(website.port, '/');
    if (!homePlain.body.includes('https://website-check.example/')) errors.push('SITE_URL was not substituted in HTML');
    if (!homePlain.body.includes('id="siteConfig"') || homePlain.body.includes('{{SITE_CONFIG_JSON}}')) {
      errors.push('siteConfig JSON was not injected into index.html');
    }
    if (!homePlain.body.includes('"apiBaseUrl"')) errors.push('siteConfig is missing apiBaseUrl');
    if (!homePlain.body.includes('"qrEnabled":true')) errors.push('siteConfig must enable the QR for a real HTTPS SITE_URL');
    if (homePlain.body.includes('{{SCREENSHOTS_JSON}}') || homePlain.body.includes('{{PROMO_VIDEO_JSON}}')) {
      errors.push('screenshots or promo-video placeholders were not replaced');
    }
    const screens = jsonScript(homePlain.body, 'screensJson');
    if (!Array.isArray(screens) || screens.length !== screenFiles.length) {
      errors.push(`screenshots manifest should contain ${screenFiles.length} entries`);
    } else if (!screens.every((shot) => typeof shot.src === 'string' && shot.src.startsWith('/assets/screens/') && shot.width > 0 && shot.height > 0)) {
      errors.push('screenshots manifest contains an invalid entry');
    }
    const promoVideo = jsonScript(homePlain.body, 'promoVideoJson');
    if (!promoVideo || promoVideo.url !== PROMO_VIDEO_URL || promoVideo.poster !== '/assets/media/poster.jpg') {
      errors.push('promo-video JSON was not injected or the URL/poster is wrong');
    }
    const promoOrigin = new URL(PROMO_VIDEO_URL).origin;
    if (!String(home.headers['content-security-policy'] || '').includes(`media-src 'self' ${promoOrigin}`)) {
      errors.push('promo-video origin is missing from the CSP media-src');
    }
    const blockedMedia = await request(website.port, '/assets/media/clip.mp4');
    if (blockedMedia.status !== 404) errors.push('raw video files must not be served from the website');
    const robots = await request(website.port, '/robots.txt');
    const sitemapResponse = await request(website.port, '/sitemap.xml');
    if (!robots.body.includes('https://website-check.example/sitemap.xml')) errors.push('SITE_URL was not substituted in robots.txt');
    if (!/^Disallow: \/download$/m.test(robots.body) || !/^Disallow: \/links$/m.test(robots.body)) errors.push('robots.txt is missing download/links exclusions');
    if (!sitemapResponse.body.includes('https://website-check.example/')) errors.push('SITE_URL was not substituted in sitemap.xml');
    if (sitemapResponse.body.includes('/links<') || sitemapResponse.body.includes('/download<')) errors.push('sitemap.xml lists /links or /download');

    const cleanPages = {
      '/privacy': 'data-i18n="doc.privacyTitle"',
      '/terms': 'data-i18n="doc.termsTitle"',
      '/delete-account': 'data-i18n="doc.deleteTitle"',
      '/links': 'class="links-shell"',
    };
    for (const [cleanPath, marker] of Object.entries(cleanPages)) {
      const page = await request(website.port, cleanPath);
      if (page.status !== 200 || !page.body.includes(marker)) {
        errors.push(`${cleanPath} did not serve the expected clean page`);
      }
      assertSecurityHeaders(page, cleanPath);
      const pageCsp = page.headers['content-security-policy'] || '';
      if (pageCsp.includes('connect-src') && !pageCsp.includes(new URL(mock.url).origin)) {
        errors.push(`${cleanPath}: CSP connect-src does not allow the API origin`);
      }
      if (page.body.includes('{{SITE_CONFIG_JSON}}')) errors.push(`${cleanPath}: siteConfig placeholder not replaced`);
    }

    const asset = await request(website.port, '/assets/img/logo.png');
    if (!String(asset.headers['cache-control']).includes('immutable')) errors.push('fixed image asset is not immutable-cached');
    const health = await request(website.port, '/healthz');
    if (health.status !== 200) errors.push('/healthz did not return 200');
    assertSecurityHeaders(health, '/healthz');

    const qr = await request(website.port, '/qr.svg');
    if (qr.status !== 200 || qr.headers['content-type'] !== 'image/svg+xml') errors.push('/qr.svg did not return 200 image/svg+xml');
    if (!String(qr.body || '').includes('<svg')) errors.push('/qr.svg does not contain valid SVG');
    if (!String(qr.headers['cache-control'] || '').includes('max-age')) errors.push('/qr.svg missing Cache-Control header');
    assertSecurityHeaders(qr, '/qr.svg');

    noQrWebsite = await startWebsite(mock, { SITE_URL: '' });
    const disabledQr = await request(noQrWebsite.port, '/qr.svg');
    if (disabledQr.status !== 404) errors.push('/qr.svg must be 404 when SITE_URL is not a real HTTPS origin');
    const noQrHome = await request(noQrWebsite.port, '/');
    if (!noQrHome.body.includes('"qrEnabled":false')) errors.push('siteConfig must disable the QR when SITE_URL is missing');
    await stopChild(noQrWebsite.child);
    noQrWebsite = null;

    const redirect = await request(website.port, '/download', { 'x-forwarded-proto': 'https' });
    if (redirect.status !== 302 || redirect.headers.location !== 'https://downloads.example.test/waslny.apk') errors.push('/download valid URL did not return the expected 302');
    if (redirect.headers['cache-control'] !== 'no-store') errors.push('/download redirect is not no-store');
    if (!redirect.headers['strict-transport-security']) errors.push('HTTPS proxy request is missing HSTS');
    assertSecurityHeaders(redirect, '/download 302');

    // The buttons and QR point at the tracked route, which forwards to the API
    // so a click is counted before the APK redirect.
    const tracked = await request(website.port, '/public/app/download?source=website');
    if (tracked.status !== 302 || tracked.headers.location !== `${mock.url}/public/app/download?source=website`) {
      errors.push('/public/app/download did not forward to the API tracking endpoint');
    }
    if (tracked.headers['cache-control'] !== 'no-store') errors.push('tracked download redirect is not no-store');
    assertSecurityHeaders(tracked, '/public/app/download 302');
    const trackedQr = await request(website.port, '/public/app/download?source=qr');
    if (!String(trackedQr.headers.location).endsWith('/public/app/download?source=qr')) {
      errors.push('/public/app/download?source=qr lost the QR source');
    }
    const trackedUnknown = await request(website.port, '/public/app/download?source=spam');
    if (!String(trackedUnknown.headers.location).endsWith('/public/app/download?source=other')) {
      errors.push('/public/app/download must map an unknown source to other');
    }
    if (!homePlain.body.includes('href="/public/app/download?source=website"')) {
      errors.push('download buttons do not use the tracked endpoint');
    }

    const notFound = await request(website.port, '/no-such-page');
    if (notFound.status !== 404 || !notFound.body.includes('class="error-page"')) errors.push('unknown path did not serve 404.html with 404 status');
    assertSecurityHeaders(notFound, '404');
    const traversal = await request(website.port, '/%2e%2e%2fserver.mjs');
    if (traversal.status !== 400 || traversal.body.includes('createServer')) errors.push('path traversal request was not safely rejected');
    assertSecurityHeaders(traversal, 'path traversal');

    await stopChild(website.child);
    website = null;
    await new Promise((resolve) => mock.server.close(resolve));
    mock = null;

    failingMock = await startMockApi(503, null);
    failingWebsite = await startWebsite(failingMock);
    const unavailable = await request(failingWebsite.port, '/download');
    if (unavailable.status !== 503 || unavailable.headers['cache-control'] !== 'no-store') errors.push('/download API failure did not return no-store 503');
    if (unavailable.body.includes('127.0.0.1') || unavailable.body.includes('Error:')) errors.push('/download failure leaked internal details');
    assertSecurityHeaders(unavailable, '/download 503');
    const healthWithoutApi = await request(failingWebsite.port, '/healthz');
    if (healthWithoutApi.status !== 200) errors.push('/healthz depends on the API');
    assertSecurityHeaders(healthWithoutApi, '/healthz without API');
  } catch (error) {
    errors.push(`local HTTP tests could not complete: ${error.message}`);
  } finally {
    if (website) await stopChild(website.child);
    if (noQrWebsite) await stopChild(noQrWebsite.child);
    if (failingWebsite) await stopChild(failingWebsite.child);
    if (mock?.server.listening) await new Promise((resolve) => mock.server.close(resolve));
    if (failingMock?.server.listening) await new Promise((resolve) => failingMock.server.close(resolve));
  }
}

await runHttpTests();

/* --------------------------------- report -------------------------------- */
const totalBytes = REQUIRED
  .filter((f) => fs.existsSync(path.join(ROOT, f)))
  .reduce((sum, f) => sum + fs.statSync(path.join(ROOT, f)).size, 0);

console.log(`Waslny Orders website — verified ${REQUIRED.length} files, ${(totalBytes / 1024).toFixed(1)} KB total`);
console.log(`  i18n: ${dictKeys.size} keys defined, ${usedKeys.size} used in markup`);
console.log('  HTTP: routes, security headers, compression, download, cache, health and traversal checked locally');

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
