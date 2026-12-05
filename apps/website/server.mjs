/* ==========================================================================
   Waslny Orders — static file server (zero dependencies)
   - Serves the landing page on the PORT provided by Railway (0.0.0.0)
   - Gzip for text assets, sensible cache headers, security headers
   - /robots.txt and /sitemap.xml are rewritten to the SITE_URL variable
   - Serves 404.html with a real 404 status code
   ========================================================================== */
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

/** Placeholder origin written in the HTML/SEO files — replaced at runtime. */
const PLACEHOLDER_ORIGIN = 'https://waslny-orders.up.railway.app';
const SITE_URL = (process.env.SITE_URL || PLACEHOLDER_ORIGIN).replace(/\/+$/, '');
const API_BASE_URL = (process.env.API_BASE_URL || '').replace(/\/+$/, '');
const DOWNLOAD_ALLOWED_HOSTS = (process.env.DOWNLOAD_ALLOWED_HOSTS || '')
  .split(',')
  .map((host) => host.trim().toLowerCase())
  .filter(Boolean);
const DOWNLOAD_CACHE_MS = 60_000;
let downloadCache = null;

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
  html: 'public, max-age=60',
  asset: 'public, max-age=86400',
  image: 'public, max-age=604800'
};

function cacheFor(ext) {
  if (ext === '.html') return CACHE.html;
  if (Object.hasOwn(MIME, ext) && MIME[ext].startsWith('image/')) return CACHE.image;
  return CACHE.asset;
}

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  res.setHeader('X-Powered-By', 'Waslny Orders');
}

function send(res, status, headers, body, headOnly) {
  res.writeHead(status, headers);
  if (headOnly) { res.end(); return; }
  res.end(body);
}

async function readSafe(urlPath) {
  const decoded = decodeURIComponent(urlPath.split('?')[0].split('#')[0]);
  const normalized = path.posix.normalize(decoded).replace(/^(\.\.[/\\])+/, '');
  const target = path.resolve(ROOT, '.' + (normalized.startsWith('/') ? normalized : `/${normalized}`));

  if (target !== ROOT && !target.startsWith(ROOT + path.sep)) return null; // path traversal
  return target;
}

function isAllowedDownloadHost(hostname) {
  const host = hostname.toLowerCase();
  return DOWNLOAD_ALLOWED_HOSTS.some((entry) => {
    if (entry.startsWith('*.')) {
      const suffix = entry.slice(1);
      return host.endsWith(suffix) && host !== suffix.slice(1);
    }
    return host === entry;
  });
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

function sendDownloadUnavailable(res, headOnly) {
  securityHeaders(res);
  const body = Buffer.from(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>تعذر تحميل التطبيق</title></head><body style="font-family:Tahoma,sans-serif;background:#071b2d;color:#fff;min-height:100vh;margin:0;display:grid;place-items:center;text-align:center"><main style="max-width:520px;padding:24px"><h1>تعذر تحميل التطبيق حاليًا</h1><p>التنزيل غير متاح مؤقتًا. حاول مرة أخرى لاحقًا.</p><a href="/" style="display:inline-block;margin-top:12px;padding:12px 18px;border-radius:10px;background:#13c76a;color:#06231a;text-decoration:none">العودة إلى الصفحة الرئيسية</a></main></body></html>`);
  send(res, 503, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': body.length,
  }, body, headOnly);
}

function rewriteSiteUrl(buffer) {
  if (SITE_URL === PLACEHOLDER_ORIGIN) return buffer;
  return Buffer.from(
    buffer.toString('utf8').split(PLACEHOLDER_ORIGIN).join(SITE_URL),
    'utf8'
  );
}

async function serveFile(req, res, filePath, headOnly, status = 200) {
  const ext = path.extname(filePath).toLowerCase();
  const type = MIME[ext];
  if (!type) return false;

  let body = await fsp.readFile(filePath);
  if (TEXTUAL.has(ext)) body = rewriteSiteUrl(body);

  const headers = {
    'Content-Type': type,
    'Cache-Control': cacheFor(ext)
  };

  const acceptsGzip = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  if (acceptsGzip && COMPRESSIBLE.has(ext) && body.length > 1024) {
    body = zlib.gzipSync(body, { level: 6 });
    headers['Content-Encoding'] = 'gzip';
    headers['Vary'] = 'Accept-Encoding';
  }
  headers['Content-Length'] = body.length;

  send(res, status, headers, body, headOnly);
  return true;
}

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  const headOnly = req.method === 'HEAD';

  if (req.method !== 'GET' && !headOnly) {
    securityHeaders(res);
    send(res, 405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' }, 'Method Not Allowed', false);
    return;
  }

  try {
    const url = req.url || '/';
    const pathname = url.split('?')[0];

    if (pathname === '/download') {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
      const downloadUrl = await fetchDownloadUrl();
      if (!downloadUrl) {
        sendDownloadUnavailable(res, headOnly);
        log(req, res, pathname, started);
        return;
      }
      securityHeaders(res);
      send(res, 302, {
        'Location': downloadUrl,
        'Cache-Control': 'no-store',
        'Pragma': 'no-cache',
        'Content-Length': '0',
      }, '', headOnly);
      log(req, res, pathname, started);
      return;
    }

    // Health endpoint used by Railway.
    if (pathname === '/health' || pathname === '/healthz') {
      securityHeaders(res);
      const body = Buffer.from(JSON.stringify({ status: 'ok', service: 'waslny-website' }));
      send(res, 200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': body.length
      }, body, headOnly);
      return;
    }

    let target = await readSafe(pathname);
    if (!target) {
      securityHeaders(res);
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
      securityHeaders(res);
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

    securityHeaders(res);
    const ok = await serveFile(req, res, target, headOnly);
    if (!ok) {
      send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Not Found', headOnly);
    }
    log(req, res, pathname, started);
  } catch (err) {
    console.error('[server] error:', err?.message || err);
    securityHeaders(res);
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

server.listen(PORT, HOST, () => {
  console.log(`Waslny Orders landing page → http://${HOST}:${PORT} (site: ${SITE_URL})`);
});

server.on('error', (err) => {
  console.error('[server] failed to start:', err?.message || err);
  process.exit(1);
});
