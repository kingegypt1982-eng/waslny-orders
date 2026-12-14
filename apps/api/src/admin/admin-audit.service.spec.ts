import { AdminAuditOutcome } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  AdminAuditService,
  adminRoutePattern,
  sanitizeAuditValue,
  summarizeAuditBody,
} from './admin-audit.service';

describe('admin audit helpers', () => {
  it('redacts every credential-looking key at any depth, case-insensitively', () => {
    const sanitized = sanitizeAuditValue({
      email: 'owner@example.com',
      password: 'hunter2',
      newPassword: 'hunter3',
      refreshToken: 'rt',
      Authorization: 'Bearer abc',
      nested: {
        apiKey: 'sk_live',
        clientSecret: 'shh',
        keep: 'visible',
      },
      list: [{ token: 't', note: 'ok' }],
    });

    expect(sanitized).toEqual({
      email: 'owner@example.com',
      password: '[REDACTED]',
      newPassword: '[REDACTED]',
      refreshToken: '[REDACTED]',
      Authorization: '[REDACTED]',
      nested: {
        apiKey: '[REDACTED]',
        clientSecret: '[REDACTED]',
        keep: 'visible',
      },
      list: [{ token: '[REDACTED]', note: 'ok' }],
    });
  });

  it('truncates a body larger than 2KB instead of storing it', () => {
    const big: Record<string, string> = {};
    for (let i = 0; i < 300; i += 1) big[`field${i}`] = 'value';

    const summary = summarizeAuditBody(big) as {
      truncated: boolean;
      bytes: number;
      preview: string;
    };

    expect(summary.truncated).toBe(true);
    expect(summary.bytes).toBeGreaterThan(2048);
    expect(summary.preview.length).toBeLessThanOrEqual(2048);
  });

  it('returns undefined for empty or non-object bodies', () => {
    expect(summarizeAuditBody(undefined)).toBeUndefined();
    expect(summarizeAuditBody({})).toBeUndefined();
    expect(summarizeAuditBody([])).toBeUndefined();
    expect(summarizeAuditBody('text')).toBeUndefined();
  });

  it('uses the route pattern and strips the api prefix', () => {
    expect(adminRoutePattern({ route: { path: '/admin/orders/:id' } })).toBe(
      '/admin/orders/:id',
    );
    expect(adminRoutePattern({ originalUrl: '/api/v1/admin/orders/42?x=1' })).toBe(
      '/admin/orders/42',
    );
    expect(adminRoutePattern({})).toBe('/');
  });
});

describe('AdminAuditService.recordRequest', () => {
  const prisma = {
    adminAuditLog: {
      create: jest.fn().mockResolvedValue({ id: 'log1' }),
    },
  };
  const service = new AdminAuditService(prisma as unknown as PrismaService);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('persists admin id, method, route pattern, target and redacted body', async () => {
    await service.recordRequest(
      {
        method: 'post',
        route: { path: '/admin/admins/:userId/reset-password' },
        params: { userId: 'u2' },
        body: { password: 'secret-value', note: 'reset' },
        ip: '1.2.3.4',
        headers: { 'user-agent': 'jest' },
        user: { id: 'a1' },
      },
      { statusCode: 201, outcome: AdminAuditOutcome.SUCCESS },
    );

    expect(prisma.adminAuditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        adminId: 'a1',
        method: 'POST',
        route: '/admin/admins/:userId/reset-password',
        targetId: 'u2',
        statusCode: 201,
        outcome: AdminAuditOutcome.SUCCESS,
        bodySummary: { password: '[REDACTED]', note: 'reset' },
        ip: '1.2.3.4',
        userAgent: 'jest',
      }),
    });
    const data = prisma.adminAuditLog.create.mock.calls[0][0].data;
    expect(JSON.stringify(data.bodySummary)).not.toContain('secret-value');
  });

  it('does not store bodies for GET/HEAD requests', async () => {
    await service.recordRequest(
      { method: 'GET', route: { path: '/admin/orders' }, body: { password: 'x' } },
      { statusCode: 200, outcome: AdminAuditOutcome.SUCCESS },
    );

    expect(prisma.adminAuditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ bodySummary: undefined }),
    });
  });

  it('never turns a successful action into a failure when the write fails', async () => {
    prisma.adminAuditLog.create.mockRejectedValueOnce(new Error('db down'));

    await expect(
      service.recordRequest(
        { method: 'PATCH', route: { path: '/admin/pricing' }, user: { id: 'a1' } },
        { statusCode: 200, outcome: AdminAuditOutcome.SUCCESS },
      ),
    ).resolves.toBeUndefined();
  });
});
