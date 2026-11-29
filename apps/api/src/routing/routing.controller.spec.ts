import { INestApplication } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { JwtStrategy } from '../auth/jwt.strategy';
import { PrismaService } from '../prisma/prisma.service';
import { OrsRoutingProvider } from './ors-routing.provider';
import { RoutingController } from './routing.controller';
import { RoutingService } from './routing.service';
import { StraightLineRoutingProvider } from './straight-line-routing.provider';

// Nest bootstrap is slow under the full parallel suite on this machine.
jest.setTimeout(30000);

describe('Routing endpoints', () => {
  let app: INestApplication;
  let jwt: JwtService;

  beforeAll(async () => {
    process.env.JWT_SECRET = 'routing-unit-secret';
    const module = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: 'routing-unit-secret' })],
      controllers: [RoutingController],
      providers: [
        JwtStrategy,
        OrsRoutingProvider,
        StraightLineRoutingProvider,
        RoutingService,
        {
          provide: PrismaService,
          useValue: {
            user: {
              findUnique: jest.fn(async ({ where }: any) => ({
                id: where.id,
                role: 'CLIENT',
                email: 'u@x.com',
                name: 'User',
                suspendedAt: null,
              })),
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
    delete process.env.ORS_API_KEY;
    const token = await jwt.signAsync({ sub: 'u1', role: 'CLIENT' });
    const result = await request(app.getHttpServer())
      .post('/api/v1/routes/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({
        pickup: { lat: 30.0444, lng: 31.2357 },
        dropoff: { lat: 30.0131, lng: 31.2089 },
      })
      .expect(201);

    expect(result.body.approximate).toBe(true);
    expect(result.body.distanceMeters).toBeGreaterThan(0);
  });
});
