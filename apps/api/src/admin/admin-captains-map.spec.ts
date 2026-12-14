import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { JwtStrategy } from '../auth/jwt.strategy';
import { RolesGuard } from '../auth/roles.guard';
import { AdminPermissionGuard } from './admin-permission.guard';
import { adminAccessTestProvider } from './testing/admin-access.provider';
import { PrismaService } from '../prisma/prisma.service';
import { AdminNotificationsService } from '../admin-notifications/admin-notifications.service';
import { TopUpsService } from '../topups/topups.service';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import {
  buildCaptainMap,
  CAPTAIN_MAP_ACTIVE_ORDER_STATUSES,
  CAPTAIN_MAP_STALE_AFTER_MS,
  CaptainMapProfile,
} from './captain-map';

const NOW = new Date('2026-12-10T12:00:00.000Z');
const fresh = () => new Date(NOW.getTime() - 60_000);
const stale = () => new Date(NOW.getTime() - CAPTAIN_MAP_STALE_AFTER_MS - 60_000);

function profile(
  overrides: Omit<Partial<CaptainMapProfile>, 'user'> & {
    user?: Partial<CaptainMapProfile['user']>;
  } = {},
): CaptainMapProfile {
  const userId = overrides.userId ?? 'u1';
  return {
    userId,
    vehicleType: 'motorcycle',
    rating: 4.8,
    isOnline: true,
    lastLat: 30.1,
    lastLng: 31.2,
    lastSeenAt: fresh(),
    ...overrides,
    user: {
      id: userId,
      name: 'Captain One',
      captainOrders: [],
      ...overrides.user,
    },
  };
}

describe('buildCaptainMap (pure)', () => {
  it('classifies ACTIVE, BUSY and INACTIVE and keeps no-location captains out of the list', () => {
    const result = buildCaptainMap(
      [
        profile({ userId: 'u-active', user: { name: 'Active One' } }),
        profile({
          userId: 'u-busy',
          user: { name: 'Busy One', captainOrders: [{ id: 'o1' }] },
        }),
        profile({ userId: 'u-offline', isOnline: false, user: { name: 'Offline One' } }),
        profile({ userId: 'u-stale', lastSeenAt: stale(), user: { name: 'Stale One' } }),
        profile({ userId: 'u-null', lastLat: null, lastLng: null, user: { name: 'No Location' } }),
        profile({ userId: 'u-zero', lastLat: 0, lastLng: 0, user: { name: 'Zero Zero' } }),
      ],
      NOW,
    );

    expect(result.summary).toEqual({
      active: 1,
      busy: 1,
      inactive: 2,
      noLocation: 2,
      total: 6,
    });
    expect(result.captains).toHaveLength(4);
    const byId = Object.fromEntries(result.captains.map((c) => [c.id, c]));
    expect(byId['u-active']).toMatchObject({ status: 'ACTIVE', inactiveReason: null, activeOrderId: null });
    expect(byId['u-busy']).toMatchObject({ status: 'BUSY', inactiveReason: null, activeOrderId: 'o1' });
    expect(byId['u-offline']).toMatchObject({ status: 'INACTIVE', inactiveReason: 'OFFLINE' });
    expect(byId['u-stale']).toMatchObject({ status: 'INACTIVE', inactiveReason: 'STALE' });
    expect(byId['u-null']).toBeUndefined();
    expect(byId['u-zero']).toBeUndefined();
    // Fixed order: BUSY, then ACTIVE, then INACTIVE.
    expect(result.captains.map((c) => c.status)).toEqual(['BUSY', 'ACTIVE', 'INACTIVE', 'INACTIVE']);
  });

  it('gives BUSY priority over ACTIVE and INACTIVE', () => {
    const result = buildCaptainMap(
      [
        profile({
          userId: 'u-busy-offline',
          isOnline: false,
          lastSeenAt: stale(),
          user: { name: 'Busy Offline', captainOrders: [{ id: 'o9' }] },
        }),
      ],
      NOW,
    );

    expect(result.summary).toMatchObject({ active: 0, busy: 1, inactive: 0 });
    expect(result.captains[0]).toMatchObject({
      status: 'BUSY',
      activeOrderId: 'o9',
      inactiveReason: null,
    });
  });

  it('treats a missing heartbeat, NaN, out-of-range and (0,0) coordinates as no location', () => {
    const result = buildCaptainMap(
      [
        profile({ userId: 'u-no-heartbeat', lastSeenAt: null }),
        profile({ userId: 'u-nan', lastLat: Number.NaN }),
        profile({ userId: 'u-lat', lastLat: 90.5 }),
        profile({ userId: 'u-lng', lastLng: 180.5 }),
        profile({ userId: 'u-zero', lastLat: 0, lastLng: 0 }),
        profile({ userId: 'u-valid-zero-lat', lastLat: 0, lastLng: 31.2 }),
      ],
      NOW,
    );

    expect(result.summary.noLocation).toBe(4);
    // A valid point with one zero axis is still a real coordinate.
    expect(result.captains).toHaveLength(2);
    const byId = Object.fromEntries(result.captains.map((c) => [c.id, c]));
    expect(byId['u-valid-zero-lat']).toMatchObject({ lat: 0, lng: 31.2, status: 'ACTIVE' });
    // Coordinates without a heartbeat are stale, not "no location".
    expect(byId['u-no-heartbeat']).toMatchObject({ status: 'INACTIVE', inactiveReason: 'STALE' });
  });

  it('applies status, name search and the result cap without changing the fleet summary', () => {
    const result = buildCaptainMap(
      [
        profile({ userId: 'a', user: { name: 'Ahmed Ali' } }),
        profile({ userId: 'b', user: { name: 'Bassem Omar' } }),
        profile({ userId: 'c', user: { name: 'Ahmed Zaki' } }),
        profile({
          userId: 'd',
          user: { name: 'Busy Ahmed', captainOrders: [{ id: 'o1' }] },
        }),
      ],
      NOW,
      { statuses: ['ACTIVE'], q: 'ahmed', take: 1 },
    );

    expect(result.summary).toEqual({ active: 3, busy: 1, inactive: 0, noLocation: 0, total: 4 });
    expect(result.captains).toHaveLength(1);
    expect(result.captains[0]).toMatchObject({ name: 'Ahmed Ali', status: 'ACTIVE' });

    const capped = buildCaptainMap(
      [profile({ userId: 'a' }), profile({ userId: 'b' }), profile({ userId: 'c' })],
      NOW,
      { take: 9999 },
    );
    expect(capped.captains).toHaveLength(3); // never above the available rows
  });
});

describe('AdminService.captainsMap', () => {
  const prisma = { captainProfile: { findMany: jest.fn() } };
  const service = new AdminService(
    prisma as unknown as PrismaService,
    { create: jest.fn() } as any,
    {} as any,
    {} as any,
    {} as any,
    { list: jest.fn().mockResolvedValue([]), get: jest.fn() } as any,
    { notifyUser: jest.fn() } as any,
    { get: jest.fn(), put: jest.fn(), delete: jest.fn(), exists: jest.fn(), list: jest.fn() } as any,
    { ensureGrant: jest.fn().mockResolvedValue({ granted: false, reason: 'disabled' }) } as any,
  );
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

  beforeEach(() => {
    jest.clearAllMocks();
    (service as any).captainMapCache.clear();
    (service as any).logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
  });

  it('returns the three statuses plus no-location in the summary from one query', async () => {
    prisma.captainProfile.findMany.mockResolvedValue([
      profile({ userId: 'u-active', lastSeenAt: minutesAgo(1), user: { name: 'Active One' } }),
      profile({
        userId: 'u-busy',
        lastSeenAt: minutesAgo(1),
        user: { name: 'Busy One', captainOrders: [{ id: 'o1' }] },
      }),
      profile({ userId: 'u-stale', lastSeenAt: minutesAgo(10), user: { name: 'Stale One' } }),
      profile({ userId: 'u-null', lastLat: null, lastLng: null, user: { name: 'No Location' } }),
    ]);

    const result = await service.captainsMap({});

    expect(result.summary).toEqual({ active: 1, busy: 1, inactive: 1, noLocation: 1, total: 4 });
    expect(result.captains.map((c) => c.id)).toEqual(['u-busy', 'u-active', 'u-stale']);
    expect(prisma.captainProfile.findMany).toHaveBeenCalledTimes(1);
  });

  it('queries only approved, unsuspended captains and selects no sensitive fields', async () => {
    prisma.captainProfile.findMany.mockResolvedValue([profile()]);

    const result = await service.captainsMap({});
    const args = prisma.captainProfile.findMany.mock.calls[0][0];

    expect(args.where).toEqual({
      status: 'ACTIVE',
      user: { role: 'CAPTAIN', suspendedAt: null },
    });
    expect(args.select.user.select).toEqual({
      id: true,
      name: true,
      captainOrders: {
        where: { status: { in: [...CAPTAIN_MAP_ACTIVE_ORDER_STATUSES] } },
        select: { id: true },
        orderBy: { acceptedAt: 'desc' },
        take: 1,
      },
    });
    expect(args.select).not.toHaveProperty('nationalIdEncrypted');
    expect(args.select).not.toHaveProperty('nationalIdHash');
    expect(args.select).not.toHaveProperty('fcmToken');
    expect(args.select).not.toHaveProperty('vehiclePlate');
    expect(args.select.user.select).not.toHaveProperty('email');
    expect(args.select.user.select).not.toHaveProperty('phone');

    expect(Object.keys(result.captains[0]).sort()).toEqual([
      'activeOrderId',
      'id',
      'inactiveReason',
      'lastSeenAt',
      'lat',
      'lng',
      'name',
      'rating',
      'status',
      'vehicleType',
    ]);
    expect(JSON.stringify(result)).not.toMatch(
      /phone|email|nationalId|licenseNumber|password|fcmToken|wallet|vehiclePlate/i,
    );
  });

  it('never logs names or coordinates', async () => {
    prisma.captainProfile.findMany.mockResolvedValue([
      profile({ userId: 'u1', lastLat: 30.123456, lastLng: 31.654321, user: { name: 'Ahmed Secret' } }),
    ]);
    const log = (service as any).logger.log as jest.Mock;

    await service.captainsMap({ q: 'Ahmed Secret' });

    const line = log.mock.calls.map((call) => call[0]).join('\n');
    expect(line).toContain('admin captain map requested');
    expect(line).toContain('search=yes');
    expect(line).not.toContain('Ahmed Secret');
    expect(line).not.toContain('30.123456');
    expect(line).not.toContain('31.654321');
    expect(line).not.toContain('u1');
  });

  it('caches identical filter combinations for a few seconds and keys by filter', async () => {
    prisma.captainProfile.findMany.mockResolvedValue([profile()]);

    await service.captainsMap({ status: ['ACTIVE'], q: 'one', take: 10 });
    await service.captainsMap({ status: ['ACTIVE'], q: 'one', take: 10 });
    expect(prisma.captainProfile.findMany).toHaveBeenCalledTimes(1);

    await service.captainsMap({ status: ['ACTIVE'], q: 'two', take: 10 });
    expect(prisma.captainProfile.findMany).toHaveBeenCalledTimes(2);
  });
});

describe('GET /admin/captains/map (guards and validation)', () => {
  let app: INestApplication;
  let jwt: JwtService;
  const admin = {
    captainsMap: jest.fn(),
    captain: jest.fn(),
  };

  beforeAll(async () => {
    process.env.JWT_SECRET = 'unit-test-secret';
    const users: Record<string, any> = {
      admin: { id: 'admin', role: 'ADMIN', email: 'a@x.com', name: 'Admin', suspendedAt: null },
      client: { id: 'client', role: 'CLIENT', email: 'c@x.com', name: 'Client', suspendedAt: null },
      captain: { id: 'captain', role: 'CAPTAIN', email: 'k@x.com', name: 'Captain', suspendedAt: null },
    };
    const module = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: 'unit-test-secret' })],
      controllers: [AdminController],
      providers: [
        JwtStrategy,
        RolesGuard,
        AdminPermissionGuard,
        adminAccessTestProvider,
        {
          provide: PrismaService,
          useValue: { user: { findUnique: jest.fn(async ({ where }: any) => users[where.id]) } },
        },
        { provide: AdminService, useValue: admin },
        { provide: AdminNotificationsService, useValue: {} },
        { provide: TopUpsService, useValue: {} },
      ],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
    );
    await app.init();
    jwt = module.get(JwtService);
  });

  beforeEach(() => {
    admin.captainsMap.mockReset().mockResolvedValue({
      summary: { active: 0, busy: 0, inactive: 0, noLocation: 0, total: 0 },
      captains: [],
    });
    admin.captain.mockReset();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('rejects anonymous callers with 401', async () => {
    await request(app.getHttpServer()).get('/api/v1/admin/captains/map').expect(401);
  });

  it('rejects CLIENT and CAPTAIN tokens with 403', async () => {
    for (const sub of ['client', 'captain']) {
      const token = await jwt.signAsync({ sub, role: sub.toUpperCase() });
      await request(app.getHttpServer())
        .get('/api/v1/admin/captains/map')
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
    }
  });

  it('routes to captainsMap (not captains/:userId) and parses filters for admins', async () => {
    const token = await jwt.signAsync({ sub: 'admin', role: 'ADMIN' });
    await request(app.getHttpServer())
      .get('/api/v1/admin/captains/map?status=ACTIVE,BUSY&q=ahmed&take=10')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(admin.captainsMap).toHaveBeenCalledWith(
      expect.objectContaining({ status: ['ACTIVE', 'BUSY'], q: 'ahmed', take: 10 }),
    );
    expect(admin.captain).not.toHaveBeenCalled();
  });

  it('rejects unknown statuses and a take above 500', async () => {
    const token = await jwt.signAsync({ sub: 'admin', role: 'ADMIN' });
    await request(app.getHttpServer())
      .get('/api/v1/admin/captains/map?status=AVAILABLE')
      .set('Authorization', `Bearer ${token}`)
      .expect(400);
    await request(app.getHttpServer())
      .get('/api/v1/admin/captains/map?take=501')
      .set('Authorization', `Bearer ${token}`)
      .expect(400);
    expect(admin.captainsMap).not.toHaveBeenCalled();
  });
});
