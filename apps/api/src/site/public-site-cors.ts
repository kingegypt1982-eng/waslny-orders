import type { NextFunction, Request, Response } from 'express';

/**
 * Origin-locked CORS for the two public website endpoints only.
 *
 * The API keeps its existing global CORS policy untouched. Browsers that call
 * `GET /public/site-settings` or `POST /public/leads` from the marketing site
 * are allowed only when their `Origin` header matches `SITE_URL`. Requests
 * without an `Origin` header (server-to-server fetches, curl) are left alone.
 */
export function publicSiteCors(siteUrl: string | undefined) {
  const allowed = (siteUrl ?? '').trim().replace(/\/+$/, '');

  return function handlePublicSiteCors(
    req: Request,
    res: Response,
    next: NextFunction,
  ): void {
    const origin = req.headers.origin;
    if (!origin) {
      next();
      return;
    }

    if (!allowed || origin !== allowed) {
      res.statusCode = 403;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(
        JSON.stringify({
          statusCode: 403,
          message: 'هذا الأصل غير مسموح له بالوصول إلى واجهة الموقع العامة.',
        }),
      );
      return;
    }

    res.setHeader('Access-Control-Allow-Origin', allowed);
    res.setHeader('Vary', 'Origin');

    if (req.method === 'OPTIONS') {
      const requestedMethod = req.headers['access-control-request-method'];
      const requestedHeaders = req.headers['access-control-request-headers'];
      res.setHeader(
        'Access-Control-Allow-Methods',
        typeof requestedMethod === 'string' && requestedMethod
          ? requestedMethod
          : 'GET, POST, OPTIONS',
      );
      res.setHeader(
        'Access-Control-Allow-Headers',
        typeof requestedHeaders === 'string' && requestedHeaders
          ? requestedHeaders
          : 'content-type',
      );
      res.setHeader('Access-Control-Max-Age', '600');
      res.statusCode = 204;
      res.end();
      return;
    }

    next();
  };
}
