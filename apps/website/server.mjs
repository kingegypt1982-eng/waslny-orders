/* ==========================================================================
   Waslny Orders — static file server (qrcode is the only runtime dependency)
   - Serves the landing page on the PORT provided by Railway (0.0.0.0)
   - Gzip for text assets, sensible cache headers, security headers
   - /robots.txt and /sitemap.xml are rewritten to the SITE_URL variable
   - Serves 404.html with a real 404 status code
   - /qr.svg generates a dynamic QR code pointing to the tracked download link
   - /public/app/download forwards to the API so each click is counted
   ========================================================================== */
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { default as QRCode } from 'qrcode';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

/** Placeholder origin written in the HTML/SEO files — replaced at runtime. */
const PLACEHOLDER_ORIGIN = 'https://waslny-orders.up.railway.app';
const SITE_URL = (process.env.SITE_URL || PLACEHOLDER_ORIGIN).replace(/\/+$/, '');
/** QR is only meaningful for a real public HTTPS site, never for the placeholder. */
const QR_ENABLED = SITE_URL !== PLACEHOLDER_ORIGIN && /^https:\/\//i.test(SITE_URL);
const API_BASE_URL = (process.env.API_BASE_URL || '').replace(/\/+$/, '');
let API_ORIGIN = '';
try {
  if (API_BASE_URL) API_ORIGIN = new URL(API_BASE_URL).origin;
} catch {
  API_ORIGIN = '';
}
const DOWNLOAD_ALLOWED_HOSTS = (process.env.DOWNLOAD_ALLOWED_HOSTS || '')
  .split(',')
  .map((host) => host.trim().toLowerCase())
  .filter(Boolean);
const PROMO_VIDEO_ALLOWED_HOSTS = (process.env.PROMO_VIDEO_ALLOWED_HOSTS || 'nqgfnwsildzmzoadwhii.supabase.co')
  .split(',')
  .map((host) => host.trim().toLowerCase())
  .filter(Boolean);
const DOWNLOAD_CACHE_MS = 60_000;
const SITE_SETTINGS_CACHE_MS = 60_000;
const DOWNLOAD_SOURCES = new Set(['facebook', 'instagram', 'tiktok', 'qr', 'site']);
const CLEAN_URLS = {
  '/privacy': '/privacy.html',
  '/terms': '/terms.html',
  '/delete-account': '/delete-account.html',
  '/links': '/links.html',
};
const SCREENSHOT_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const BLOCKED_MEDIA_EXTS = new Set(['.mp4', '.mov', '.webm']);
let downloadCache = null;
let siteSettingsCache = null;
let siteSettingsLastGood = null;
let screenshotManifestCache = null;
let qrSvgCache = null;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff2': 'font/woff2'
};

const COMPRESSIBLE = new Set(['.html', '.css', '.js', '.mjs', '.json', '.xml', '.txt', '.svg', '.webmanifest']);
const TEXTUAL = new Set(['.html', '.xml', '.txt']);

const CACHE = {
  html: 'no-cache',
  asset: 'public, max-age=86400',
  image: 'public, max-age=604800',
  immutable: 'public, max-age=31536000, immutable'
};

function cacheFor(urlPath, ext) {
  if (ext === '.html') return CACHE.html;
  if (urlPath.startsWith('/assets/') || ext === '.woff' || ext === '.woff2') return CACHE.immutable;
  if (Object.hasOwn(MIME, ext) && MIME[ext].startsWith('image/')) return CACHE.image;
  return CACHE.asset;
}

function isAllowedPromoVideoHost(hostname) {
  // Exact host match only. No wildcards.
  return PROMO_VIDEO_ALLOWED_HOSTS.includes(hostname.toLowerCase());
}

function validatePromoVideoUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  let parsed;
  try {
    parsed = new URL(value.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
  if (!isAllowedPromoVideoHost(parsed.hostname)) return null;
  return parsed.toString();
}

function readImageSize(buffer, ext) {
  if (ext === '.png' && buffer.length >= 24 && buffer.toString('latin1', 1, 4) === 'PNG') {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  if ((ext === '.jpg' || ext === '.jpeg') && buffer[0] === 0xFF && buffer[1] === 0xD8) {
    let offset = 2;
    while (offset + 3 < buffer.length) {
      if (buffer[offset] !== 0xFF) { offset += 1; continue; }
      const marker = buffer[offset + 1];
      const length = buffer.readUInt16BE(offset + 2);
      if (marker >= 0xC0 && marker <= 0xC3 && offset + 9 < buffer.length) {
        return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
      }
      if (!length) break;
      offset += 2 + length;
    }
  }
  if (ext === '.webp' && buffer.length >= 30 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = buffer.toString('ascii', 12, 16);
    if (chunk === 'VP8X') {
      return { width: 1 + buffer.readUIntLE(24, 3), height: 1 + buffer.readUIntLE(27, 3) };
    }
  }
  return null;
}

async function buildScreenshotManifest() {
  if (screenshotManifestCache) return screenshotManifestCache;
  const dir = path.join(ROOT, 'assets', 'screens');
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  const files = entries
    .filter((entry) => entry.isFile() && SCREENSHOT_EXTS.has(path.extname(entry.name).toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' }));
  const shots = [];
  for (const file of files) {
    const ext = path.extname(file.name).toLowerCase();
    const buffer = await fsp.readFile(path.join(dir, file.name)).catch(() => null);
    if (!buffer) continue;
    const size = readImageSize(buffer, ext);
    if (!size?.width || !size?.height) continue;
    shots.push({
      src: `/assets/screens/${encodeURIComponent(file.name)}`,
      width: size.width,
      height: size.height,
      name: file.name,
    });
  }
  screenshotManifestCache = shots;
  return shots;
}

function buildPromoVideoJson() {
  const url = validatePromoVideoUrl(process.env.PROMO_VIDEO_URL);
  const allowedHost = PROMO_VIDEO_ALLOWED_HOSTS[0] || null;
  // The poster is bundled with the site so the player has a real preview even
  // before the remote video starts loading.
  const posterFile = path.join(ROOT, 'assets', 'media', 'poster.jpg');
  const poster = fs.existsSync(posterFile) ? '/assets/media/poster.jpg' : null;
  return escapeJsonForHtml({ url, allowedHost, poster });
}

function securityHeaders(req, res, nonce = '', includeCsp = true) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=(), payment=()');
  const connectSrc = ["'self'", API_ORIGIN].filter(Boolean).join(' ');
  const promoVideoUrl = validatePromoVideoUrl(process.env.PROMO_VIDEO_URL);
  const mediaSrc = promoVideoUrl ? `'self' ${new URL(promoVideoUrl).origin}` : `'self'`;
  // CSP only applies to documents. Non-document responses use a policy
  // without a nonce, and sitemap.xml skips CSP entirely because Chrome's XML
  // viewer injects inline styles that a strict policy would block.
  if (includeCsp) {
    const scriptSrc = nonce ? `'self' 'nonce-${nonce}'` : `'self'`;
    res.setHeader('Content-Security-Policy', `default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; script-src ${scriptSrc}; style-src 'self'; img-src 'self' data:; font-src 'self'; media-src ${mediaSrc}; connect-src ${connectSrc}; frame-src 'none'; form-action 'self'`);
  }
  const forwardedProto = (req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (req.socket?.encrypted || forwardedProto === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

function send(res, status, headers, body, headOnly) {
  res.writeHead(status, headers);
  if (headOnly) { res.end(); return; }
  res.end(body);
}

async function readSafe(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath.split('?')[0].split('#')[0]);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\') || /(^|\/)\.\.($|\/)/.test(decoded)) return null;
  const normalized = path.posix.normalize(decoded);
  const target = path.resolve(ROOT, `.${normalized.startsWith('/') ? normalized : `/${normalized}`}`);
  if (target !== ROOT && !target.startsWith(ROOT + path.sep)) return null;
  const [realRoot, realTarget] = await Promise.all([
    fsp.realpath(ROOT),
    fsp.realpath(target).catch(() => null),
  ]);
  if (!realTarget) return target;
  if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) return null;
  return realTarget;
}

function isAllowedDownloadHost(hostname) {
  // Exact host match only. Wildcards are not accepted so a typo in the
  // environment variable cannot silently trust an unexpected subdomain.
  return DOWNLOAD_ALLOWED_HOSTS.includes(hostname.toLowerCase());
}

function validateDownloadUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  let parsed;
  try {
    parsed = new URL(value.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
  if (!isAllowedDownloadHost(parsed.hostname)) return null;
  return parsed.toString();
}

async function fetchDownloadUrl() {
  if (!API_BASE_URL || DOWNLOAD_ALLOWED_HOSTS.length === 0) return null;
  const now = Date.now();
  if (downloadCache && downloadCache.expiresAt > now) return downloadCache.url;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(`${API_BASE_URL}/app/version`, {
      headers: { accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const data = await response.json();
    const url = validateDownloadUrl(data?.downloadUrl);
    downloadCache = { url, expiresAt: now + DOWNLOAD_CACHE_MS };
    return url;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

const PUBLIC_SETTINGS_FIELDS = [
  'facebookUrl', 'instagramUrl', 'tiktokUrl', 'whatsappNumber', 'supportEmail',
];

function sanitizeSettings(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const result = {};
  for (const field of PUBLIC_SETTINGS_FIELDS) {
    const value = raw[field];
    if (typeof value === 'string' && value.trim()) result[field] = value.trim();
  }
  return result;
}

/**
 * Public site settings, cached for 60 seconds. A failed API call keeps the
 * last successful snapshot so contact links never disappear for a visitor.
 */
async function fetchSiteSettings() {
  if (!API_BASE_URL) return {};
  const now = Date.now();
  if (siteSettingsCache && siteSettingsCache.expiresAt > now) {
    return siteSettingsCache.data;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(`${API_BASE_URL}/public/site-settings`, {
      headers: { accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = sanitizeSettings(await response.json());
    siteSettingsLastGood = data;
    siteSettingsCache = { data, expiresAt: now + SITE_SETTINGS_CACHE_MS };
    return data;
  } catch (error) {
    const reason = error instanceof Error
      ? (error.name === 'AbortError' ? 'timeout' : error.message)
      : 'unknown';
    console.warn(
      `[site-settings] fetch failed (${reason}); serving ${siteSettingsLastGood ? 'last successful snapshot' : 'empty settings'}`,
    );
    return siteSettingsLastGood || {};
  } finally {
    clearTimeout(timeout);
  }
}

function escapeJsonForHtml(value) {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (char) => {
    if (char === '<') return '\\u003c';
    if (char === '>') return '\\u003e';
    if (char === '&') return '\\u0026';
    if (char === '\u2028') return '\\u2028';
    return '\\u2029';
  });
}

async function buildSiteConfigJson() {
  const settings = await fetchSiteSettings();
  const promoVideo = JSON.parse(buildPromoVideoJson());
  return escapeJsonForHtml({ apiBaseUrl: API_BASE_URL, qrEnabled: QR_ENABLED, settings, promoVideo });
}

function sendDownloadUnavailable(req, res, headOnly, nonce) {
  securityHeaders(req, res, nonce);
  const body = Buffer.from(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title data-i18n="download.errorTitle">تعذر تحميل التطبيق</title><link rel="icon" href="/assets/img/favicon.ico" sizes="any"><link rel="stylesheet" href="/styles.css"></head><body><main class="download-error"><h1 data-i18n="download.errorTitle">تعذر تحميل التطبيق حاليًا</h1><p data-i18n="download.errorDesc">التنزيل غير متاح مؤقتًا. حاول مرة أخرى لاحقًا.</p><a class="btn btn-primary" href="/" data-i18n="download.errorHome">العودة إلى الصفحة الرئيسية</a><script src="/main.js" defer></script></main></body></html>`);
  send(res, 503, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': body.length,
  }, body, headOnly);
}

function rewriteSiteUrl(buffer) {
  return Buffer.from(buffer.toString('utf8')
    .split(PLACEHOLDER_ORIGIN).join(SITE_URL)
    .split('{{SITE_URL}}').join(SITE_URL), 'utf8');
}

async function serveFile(req, res, filePath, headOnly, status = 200) {
  const ext = path.extname(filePath).toLowerCase();
  const type = MIME[ext];
  if (!type) return false;

  let body = await fsp.readFile(filePath);
  if (TEXTUAL.has(ext)) body = rewriteSiteUrl(body);
  const nonce = ext === '.html' ? randomBytes(18).toString('base64') : '';
  if (nonce) body = Buffer.from(body.toString('utf8').replaceAll('{{CSP_NONCE}}', nonce), 'utf8');
  if (ext === '.html' && body.includes('{{SITE_CONFIG_JSON}}')) {
    const config = await buildSiteConfigJson();
    body = Buffer.from(body.toString('utf8').replaceAll('{{SITE_CONFIG_JSON}}', config), 'utf8');
  }
  if (ext === '.html' && body.includes('{{SCREENSHOTS_JSON}}')) {
    const shots = await buildScreenshotManifest();
    body = Buffer.from(body.toString('utf8').replaceAll('{{SCREENSHOTS_JSON}}', escapeJsonForHtml(shots)), 'utf8');
  }
  if (ext === '.html' && body.includes('{{PROMO_VIDEO_JSON}}')) {
    body = Buffer.from(body.toString('utf8').replaceAll('{{PROMO_VIDEO_JSON}}', buildPromoVideoJson()), 'utf8');
  }
  // CSP only governs documents. Chrome's built-in XML viewer injects inline
  // styles into sitemap.xml, so sending a strict policy with it only produces
  // console violations for a file humans never read in the browser.
  securityHeaders(req, res, nonce, ext !== '.xml');

  const headers = {
    'Content-Type': type,
    'Cache-Control': cacheFor(req.url?.split('?')[0] || '/', ext)
  };

  const encodings = req.headers['accept-encoding'] || '';
  if (/\bbr\b/.test(encodings) && COMPRESSIBLE.has(ext) && body.length > 1024) {
    body = zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } });
    headers['Content-Encoding'] = 'br';
    headers.Vary = 'Accept-Encoding';
  } else if (/\bgzip\b/.test(encodings) && COMPRESSIBLE.has(ext) && body.length > 1024) {
    body = zlib.gzipSync(body, { level: 6 });
    headers['Content-Encoding'] = 'gzip';
    headers.Vary = 'Accept-Encoding';
  }
  headers['Content-Length'] = body.length;

  send(res, status, headers, body, headOnly);
  return true;
}

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  const headOnly = req.method === 'HEAD';

  if (req.method !== 'GET' && !headOnly) {
    securityHeaders(req, res);
    send(res, 405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' }, 'Method Not Allowed', false);
    return;
  }

  try {
    const url = req.url || '/';
    let pathname = url.split('?')[0];

    // Public download entry used by the site buttons and the QR code. The API
    // records an aggregate click and then redirects to the APK, so the visitor
    // keeps a single canonical tracking URL. Without a configured API we fall
    // back to the previous direct redirect.
    if (pathname === '/public/app/download') {
      const nonce = randomBytes(18).toString('base64');
      securityHeaders(req, res, nonce);
      const source = requestedDownloadSource(url);
      if (API_BASE_URL) {
        send(res, 302, {
          'Location': `${API_BASE_URL}/public/app/download?source=${source}`,
          'Cache-Control': 'no-store',
          'Pragma': 'no-cache',
          'Content-Length': '0',
        }, '', headOnly);
        logDownload(source, 'tracked');
        log(req, res, pathname, started);
        return;
      }
      const downloadUrl = await fetchDownloadUrl();
      if (!downloadUrl) {
        sendDownloadUnavailable(req, res, headOnly, nonce);
        logDownload(source, 'unavailable');
        log(req, res, pathname, started);
        return;
      }
      send(res, 302, {
        'Location': downloadUrl,
        'Cache-Control': 'no-store',
        'Pragma': 'no-cache',
        'Content-Length': '0',
      }, '', headOnly);
      logDownload(source, 'redirect');
      log(req, res, pathname, started);
      return;
    }

    if (pathname === '/download') {
      const nonce = randomBytes(18).toString('base64');
      securityHeaders(req, res, nonce);
      const downloadUrl = await fetchDownloadUrl();
      if (!downloadUrl) {
        sendDownloadUnavailable(req, res, headOnly, nonce);
        logDownload(downloadSource(url), 'unavailable');
        log(req, res, pathname, started);
        return;
      }
      securityHeaders(req, res, nonce);
      send(res, 302, {
        'Location': downloadUrl,
        'Cache-Control': 'no-store',
        'Pragma': 'no-cache',
        'Content-Length': '0',
      }, '', headOnly);
      logDownload(downloadSource(url), 'redirect');
      log(req, res, pathname, started);
      return;
    }

    // Health endpoint used by Railway.
    if (pathname === '/health' || pathname === '/healthz') {
      securityHeaders(req, res);
      const body = Buffer.from(JSON.stringify({ status: 'ok', service: 'waslny-website' }));
      send(res, 200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': body.length
      }, body, headOnly);
      return;
    }

    // Dynamic QR code for download - only when SITE_URL is a real https origin.
    if (pathname === '/qr.svg') {
      if (!QR_ENABLED) {
        securityHeaders(req, res);
        send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Not Found', headOnly);
        log(req, res, pathname, started);
        return;
      }
      if (!qrSvgCache) {
        qrSvgCache = await QRCode.toString(`${SITE_URL}/public/app/download?source=qr`, {
          type: 'svg',
          errorCorrectionLevel: 'Q',
          margin: 2,
          color: { dark: '#071B2D', light: '#FFFFFF' },
        });
      }
      securityHeaders(req, res);
      const body = Buffer.from(qrSvgCache, 'utf8');
      send(res, 200, {
        'Content-Type': 'image/svg+xml',
        'Cache-Control': 'public, max-age=86400',
        'Content-Length': body.length
      }, body, headOnly);
      log(req, res, pathname, started);
      return;
    }

    // Browsers and crawlers still probe /favicon.ico directly.
    if (pathname === '/favicon.ico') pathname = '/assets/img/favicon.ico';

    // Clean, extension-less legal and bio URLs. The `.html` files stay
    // reachable for old links, but canonical URLs use the clean form.
    if (CLEAN_URLS[pathname]) pathname = CLEAN_URLS[pathname];

    // Raw video files are never served from this site: the promo video is
    // streamed from the approved external host, and anything dropped in
    // assets/media must not become a public download.
    if (BLOCKED_MEDIA_EXTS.has(path.extname(pathname).toLowerCase())) {
      securityHeaders(req, res);
      send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Not Found', headOnly);
      log(req, res, pathname, started);
      return;
    }

    let target = await readSafe(pathname);
    if (!target) {
      securityHeaders(req, res);
      send(res, 400, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Bad Request', headOnly);
      return;
    }

    let stats = await fsp.stat(target).catch(() => null);
    if (stats?.isDirectory()) {
      target = path.join(target, 'index.html');
      stats = await fsp.stat(target).catch(() => null);
    }

    if (!stats?.isFile()) {
      const notFound = path.join(ROOT, '404.html');
      let handled = false;
      if (fs.existsSync(notFound)) {
        handled = await serveFile(req, res, notFound, headOnly, 404).catch(() => false);
      }
      if (!handled) {
        send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Not Found', headOnly);
      }
      log(req, res, pathname, started);
      return;
    }

    const ok = await serveFile(req, res, target, headOnly);
    if (!ok) {
      securityHeaders(req, res);
      send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Not Found', headOnly);
    }
    log(req, res, pathname, started);
  } catch (err) {
    console.error('[server] request failed');
    securityHeaders(req, res);
    if (!res.headersSent) {
      send(res, 500, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Internal Server Error', false);
    } else {
      res.end();
    }
  }
});

function log(req, res, pathname, started) {
  console.log(`${req.method} ${pathname} ${res.statusCode} ${Date.now() - started}ms`);
}

function downloadSource(requestUrl) {
  try {
    const source = (new URL(requestUrl, 'http://localhost').searchParams.get('src') || '').toLowerCase();
    return DOWNLOAD_SOURCES.has(source) ? source : 'other';
  } catch {
    return 'other';
  }
}

/** Source allow-list for the tracking route; unknown values become `other`. */
function requestedDownloadSource(requestUrl) {
  try {
    const source = (new URL(requestUrl, 'http://localhost').searchParams.get('source') || '').toLowerCase();
    if (source === 'website' || source === 'qr' || source === 'update') return source;
    if (source === 'site') return 'website';
    return 'other';
  } catch {
    return 'other';
  }
}

/** One line per download attempt. No IP, no cookies, no analytics. */
function logDownload(src, result) {
  console.log(JSON.stringify({
    time: new Date().toISOString(),
    event: 'download',
    src,
    result,
  }));
}

server.listen(PORT, HOST, () => {
  console.log(`Waslny Orders landing page → http://${HOST}:${PORT} (site: ${SITE_URL})`);
});

server.on('error', (err) => {
  console.error('[server] failed to start:', err?.message || err);
  process.exit(1);
});
