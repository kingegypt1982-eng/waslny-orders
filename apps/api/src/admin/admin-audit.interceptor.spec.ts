import {
  BadRequestException,
  ForbiddenException,
  ExecutionContext,
  NotFoundException,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AdminAuditOutcome } from '@prisma/client';
import { lastValueFrom, of, throwError } from 'rxjs';
import { ADMIN_AUDIT_READ_KEY } from './admin-access.decorators';
import { AdminAuditInterceptor, isAdminRequestPath } from './admin-audit.interceptor';
import { AdminAuditService } from './admin-audit.service';

class DummyController {}

const plainHandler = () => undefined;
const auditReadHandler = () => undefined;
SetMetadata(ADMIN_AUDIT_READ_KEY, true)(auditReadHandler);

describe('AdminAuditInterceptor', () => {
  const audit = { recordRequest: jest.fn().mockResolvedValue(undefined) };
  const interceptor = new AdminAuditInterceptor(
    audit as unknown as AdminAuditService,
    new Reflector(),
  );

  const context = (
    path: string,
    method: string,
    statusCode = 200,
    handler: (...args: never[]) => unknown = plainHandler,
  ) =>
    ({
      getHandler: () => handler,
      getClass: () => DummyController,
      switchToHttp: () => ({
        getRequest: () => ({
          originalUrl: path,
          method,
          route: { path },
          params: {},
          body: { value: 1 },
          headers: {},
          user: { id: 'a1' },
        }),
        getResponse: () => ({ statusCode }),
      }),
    }) as unknown as ExecutionContext;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('recognises only /admin paths, with or without the global prefix', () => {
    expect(isAdminRequestPath({ originalUrl: '/api/v1/admin/orders' })).toBe(true);
    expect(isAdminRequestPath({ originalUrl: '/admin' })).toBe(true);
    expect(isAdminRequestPath({ originalUrl: '/api/v1/admins' })).toBe(false);
    expect(isAdminRequestPath({ originalUrl: '/api/v1/captains' })).toBe(false);
    expect(isAdminRequestPath({})).toBe(false);
  });

  it('does not audit plain GET or HEAD requests (the guard audits 403s itself)', async () => {
    await lastValueFrom(interceptor.intercept(context('/api/v1/admin/orders', 'GET'), { handle: () => of('ok') }));
    await lastValueFrom(interceptor.intercept(context('/api/v1/admin/orders', 'HEAD'), { handle: () => of('ok') }));

    expect(audit.recordRequest).not.toHaveBeenCalled();
  });

  it('audits a successful GET that opts in with @AuditRead()', async () => {
    await lastValueFrom(
      interceptor.intercept(
        context('/api/v1/admin/orders/o1/chat', 'GET', 200, auditReadHandler),
        { handle: () => of({ messages: [] }) },
      ),
    );

    expect(audit.recordRequest).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'GET' }),
      { statusCode: 200, outcome: AdminAuditOutcome.SUCCESS },
    );
  });

  it('does not audit a failed opt-in read', async () => {
    const missing = new NotFoundException('missing');
    await expect(
      lastValueFrom(
        interceptor.intercept(
          context('/api/v1/admin/orders/o1/invoice/photo', 'GET', 200, auditReadHandler),
          { handle: () => throwError(() => missing) },
        ),
      ),
    ).rejects.toBe(missing);

    expect(audit.recordRequest).not.toHaveBeenCalled();
  });

  it('does not audit a non-admin GET even when the handler opts in', async () => {
    await lastValueFrom(
      interceptor.intercept(
        context('/api/v1/orders/o1', 'GET', 200, auditReadHandler),
        { handle: () => of('ok') },
      ),
    );

    expect(audit.recordRequest).not.toHaveBeenCalled();
  });

  it('does not audit non-admin writes', async () => {
    await lastValueFrom(
      interceptor.intercept(context('/api/v1/orders', 'POST'), { handle: () => of('ok') }),
    );

    expect(audit.recordRequest).not.toHaveBeenCalled();
  });

  it('records a successful non-GET admin write with the response status', async () => {
    await lastValueFrom(
      interceptor.intercept(context('/api/v1/admin/orders/42', 'PATCH', 200), {
        handle: () => of({ ok: true }),
      }),
    );

    expect(audit.recordRequest).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'PATCH' }),
      { statusCode: 200, outcome: AdminAuditOutcome.SUCCESS },
    );
  });

  it('records failed and denied writes then rethrows the original error', async () => {
    const bad = new BadRequestException('bad');
    await expect(
      lastValueFrom(
        interceptor.intercept(context('/api/v1/admin/orders/42', 'PATCH'), {
          handle: () => throwError(() => bad),
        }),
      ),
    ).rejects.toBe(bad);
    expect(audit.recordRequest).toHaveBeenLastCalledWith(expect.anything(), {
      statusCode: 400,
      outcome: AdminAuditOutcome.FAILED,
    });

    const forbidden = new ForbiddenException('no');
    await expect(
      lastValueFrom(
        interceptor.intercept(context('/api/v1/admin/pricing', 'PATCH'), {
          handle: () => throwError(() => forbidden),
        }),
      ),
    ).rejects.toBe(forbidden);
    expect(audit.recordRequest).toHaveBeenLastCalledWith(expect.anything(), {
      statusCode: 403,
      outcome: AdminAuditOutcome.DENIED,
    });
  });

  it('records unexpected errors as a 500 failure', async () => {
    const boom = new Error('boom');
    await expect(
      lastValueFrom(
        interceptor.intercept(context('/api/v1/admin/orders/42', 'POST'), {
          handle: () => throwError(() => boom),
        }),
      ),
    ).rejects.toBe(boom);

    expect(audit.recordRequest).toHaveBeenLastCalledWith(expect.anything(), {
      statusCode: 500,
      outcome: AdminAuditOutcome.FAILED,
    });
  });
});
