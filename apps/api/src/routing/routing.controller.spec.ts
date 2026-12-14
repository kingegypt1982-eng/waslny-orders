import { INestApplication } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { JwtStrategy } from '../auth/jwt.strategy';
import { RolesGuard } from '../auth/roles.guard';
import { AdminPermissionGuard } from '../admin/admin-permission.guard';
import { adminAccessTestProvider } from '../admin/testing/admin-access.provider';
import { PrismaService } from '../prisma/prisma.service';
import { AdminRoutingController } from './admin-routing.controller';
import { OrsRoutingProvider } from './ors-routing.provider';
import { RoutingController } from './routing.controller';
import { RoutingService } from './routing.service';
import { StraightLineRoutingProvider } from './straight-line-routing.provider';

// Nest bootstrap is slow under the full parallel suite on this machine.
jest.setTimeout(30000);

describe('Routing endpoints', () => {
  let app: INestApplication;
  let jwt: JwtService;
  const users: Record<string, any> = {
    admin: { id: 'admin', role: 'ADMIN', email: 'a@x.com', name: 'Admin', suspendedAt: null },
    client: { id: 'client', role: 'CLIENT', email: 'u@x.com', name: 'User', suspendedAt: null },
  };

  beforeAll(async () => {
    process.env.JWT_SECRET = 'routing-unit-secret';
    const module = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: 'routing-unit-secret' })],
      controllers: [RoutingController, AdminRoutingController],
      providers: [
        JwtStrategy,
        RolesGuard,
        AdminPermissionGuard,
        adminAccessTestProvider,
        OrsRoutingProvider,
        StraightLineRoutingProvider,
        RoutingService,
        {
          provide: PrismaService,
          useValue: {
            user: {
              findUnique: jest.fn(async ({ where }: any) => users[where.id]),
            },
          },
        },
      ],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
    jwt = module.get(JwtService);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('rejects anonymous callers with 401', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/routes/preview')
      .send({ pickup: { lat: 30, lng: 31 }, dropoff: { lat: 30.1, lng: 31.1 } })
      .expect(401);
  });

  it('returns an approximate preview for a signed-in user without a key', async () => {
    const originalKey = process.env.ORS_API_KEY;
    delete process.env.ORS_API_KEY;
    const token = await jwt.signAsync({ sub: 'client', role: 'CLIENT' });
    const result = await request(app.getHttpServer())
      .post('/api/v1/routes/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({
        pickup: { lat: 30.0444, lng: 31.2357 },
        dropoff: { lat: 30.0131, lng: 31.2089 },
      })
      .expect(201);

    expect(result.body.approximate).toBe(true);
    expect(result.body.provider).toBe('fallback');
    expect(result.body.fallbackReason).toBe('NO_KEY');
    expect(result.body.distanceMeters).toBeGreaterThan(0);
    if (originalKey === undefined) delete process.env.ORS_API_KEY;
    else process.env.ORS_API_KEY = originalKey;
  });

  it('keeps /admin/routing/status admin-only', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/admin/routing/status')
      .expect(401);

    const clientToken = await jwt.signAsync({ sub: 'client', role: 'CLIENT' });
    await request(app.getHttpServer())
      .get('/api/v1/admin/routing/status')
      .set('Authorization', `Bearer ${clientToken}`)
      .expect(403);
  });

  it('returns non-sensitive routing status to an admin', async () => {
    const originalKey = process.env.ORS_API_KEY;
    delete process.env.ORS_API_KEY;
    const token = await jwt.signAsync({ sub: 'admin', role: 'ADMIN' });
    const result = await request(app.getHttpServer())
      .get('/api/v1/admin/routing/status')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(result.body).toEqual({
      provider: 'fallback',
      keyConfigured: false,
      dailyCalls: expect.any(Number),
      lastFailureReason: expect.any(String),
    });
    expect(JSON.stringify(result.body)).not.toContain('unit-test-key');
    if (originalKey === undefined) delete process.env.ORS_API_KEY;
    else process.env.ORS_API_KEY = originalKey;
  });
});
