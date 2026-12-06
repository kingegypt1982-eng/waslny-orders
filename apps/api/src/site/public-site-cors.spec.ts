import type { NextFunction, Request, Response } from 'express';
import { publicSiteCors } from './public-site-cors';

const ALLOWED = 'https://waslny.example';

function invoke(origin: string | undefined, method = 'POST', headers: Record<string, string> = {}) {
  const req = {
    headers: origin === undefined ? { ...headers } : { origin, ...headers },
    method,
  } as unknown as Request;
  const responseHeaders: Record<string, string> = {};
  const res = {
    statusCode: 200,
    setHeader(name: string, value: string) {
      responseHeaders[name.toLowerCase()] = String(value);
    },
    end: jest.fn(),
  } as unknown as Response;
  const next = jest.fn() as NextFunction;
  publicSiteCors(ALLOWED)(req, res, next);
  return { res, responseHeaders, next };
}

describe('publicSiteCors', () => {
  it('allows the configured SITE_URL and emits CORS headers', () => {
    const { responseHeaders, next } = invoke(ALLOWED);
    expect(next).toHaveBeenCalledTimes(1);
    expect(responseHeaders['access-control-allow-origin']).toBe(ALLOWED);
    expect(responseHeaders.vary).toBe('Origin');
  });

  it('rejects any other browser origin with 403', () => {
    const { res, next, responseHeaders } = invoke('https://evil.example');
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
    expect(responseHeaders['access-control-allow-origin']).toBeUndefined();
    expect(res.end).toHaveBeenCalledTimes(1);
  });

  it('lets server-to-server calls without an Origin through', () => {
    const { next } = invoke(undefined);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('answers an allowed preflight without hitting the controller', () => {
    const { res, next, responseHeaders } = invoke(ALLOWED, 'OPTIONS', {
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'content-type',
    });
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(204);
    expect(responseHeaders['access-control-allow-methods']).toBe('POST');
    expect(responseHeaders['access-control-allow-headers']).toBe('content-type');
    expect(responseHeaders['access-control-max-age']).toBe('600');
  });

  it('rejects every browser origin when SITE_URL is empty', () => {
    const req = { headers: { origin: ALLOWED }, method: 'POST' } as unknown as Request;
    const res = {
      statusCode: 200,
      setHeader: jest.fn(),
      end: jest.fn(),
    } as unknown as Response;
    const next = jest.fn() as NextFunction;
    publicSiteCors(undefined)(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
  });
});
