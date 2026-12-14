import { INestApplication, NotFoundException, UnprocessableEntityException, ValidationPipe } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { JwtStrategy } from '../auth/jwt.strategy';
import { RolesGuard } from '../auth/roles.guard';
import { AdminPermissionGuard } from '../admin/admin-permission.guard';
import { adminAccessTestProvider } from '../admin/testing/admin-access.provider';
import { PrismaService } from '../prisma/prisma.service';
import { AdminWelcomeOfferController } from './admin-welcome-offer.controller';
import { WelcomeOfferService } from './welcome-offer.service';

describe('Admin welcome offer endpoints', () => {
  let app: INestApplication;
  let jwt: JwtService;

  const grant = {
    id: 'g1',
    captainId: 'captain1',
    bonusAmount: '100.00',
    promoCommissionPercent: '5.00',
    grantedAt: new Date('2026-12-13T00:00:00Z'),
    promoEndsAt: new Date('2027-01-12T00:00:00Z'),
    grantedByAdminId: null,
  };

  const welcomeOffer = {
    overview: jest.fn().mockResolvedValue({
      settings: { id: 'default', enabled: false, captainLimit: 50 },
      stats: { grantedCount: 0, captainLimit: 50, remaining: 50, totalBonusAmount: 0, activePromoCount: 0 },
      promoCaptains: [],
    }),
    updateSettings: jest.fn().mockResolvedValue({ id: 'default', enabled: true }),
    candidates: jest.fn().mockResolvedValue([{ id: 'captain1', name: 'Captain' }]),
    grantToCaptain: jest.fn().mockResolvedValue({ granted: true, reason: 'granted', grant }),
  };

  beforeAll(async () => {
    process.env.JWT_SECRET = 'unit-test-secret';
    const users: Record<string, any> = {
      admin: { id: 'admin', role: 'ADMIN', email: 'a@x.com', name: 'Admin', suspendedAt: null },
      client: { id: 'client', role: 'CLIENT', email: 'c@x.com', name: 'Client', suspendedAt: null },
    };
    const module = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: 'unit-test-secret' })],
      controllers: [AdminWelcomeOfferController],
      providers: [
        JwtStrategy,
        RolesGuard,
        AdminPermissionGuard,
        adminAccessTestProvider,
        { provide: PrismaService, useValue: { user: { findUnique: jest.fn(async ({ where }: any) => users[where.id]) } } },
        { provide: WelcomeOfferService, useValue: welcomeOffer },
      ],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
    await app.init();
    jwt = module.get(JwtService);
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    welcomeOffer.grantToCaptain.mockResolvedValue({ granted: true, reason: 'granted', grant });
  });

  const adminToken = () => jwt.signAsync({ sub: 'admin', role: 'ADMIN' });

  it('rejects anonymous and non-admin callers', async () => {
    await request(app.getHttpServer()).get('/api/v1/admin/welcome-offer').expect(401);
    const token = await jwt.signAsync({ sub: 'client', role: 'CLIENT' });
    await request(app.getHttpServer())
      .get('/api/v1/admin/welcome-offer')
      .set('Authorization', `Bearer ${token}`)
      .expect(403);
  });

  it('serves the overview to admins', async () => {
    const token = await adminToken();
    await request(app.getHttpServer())
      .get('/api/v1/admin/welcome-offer')
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect((res) => expect(res.body.stats.captainLimit).toBe(50));
  });

  it('validates settings before saving', async () => {
    const token = await adminToken();
    await request(app.getHttpServer())
      .patch('/api/v1/admin/welcome-offer/settings')
      .set('Authorization', `Bearer ${token}`)
      .send({ captainLimit: 0 })
      .expect(400);
    await request(app.getHttpServer())
      .patch('/api/v1/admin/welcome-offer/settings')
      .set('Authorization', `Bearer ${token}`)
      .send({ unknownField: 1 })
      .expect(400);
    expect(welcomeOffer.updateSettings).not.toHaveBeenCalled();
  });

  it('saves valid settings', async () => {
    const token = await adminToken();
    await request(app.getHttpServer())
      .patch('/api/v1/admin/welcome-offer/settings')
      .set('Authorization', `Bearer ${token}`)
      .send({ enabled: true, captainLimit: 50, bonusAmount: 100, promoCommissionPercent: 5, durationDays: 30 })
      .expect(200);
    expect(welcomeOffer.updateSettings).toHaveBeenCalledWith({
      enabled: true,
      captainLimit: 50,
      bonusAmount: 100,
      promoCommissionPercent: 5,
      durationDays: 30,
    });
  });

  it('lists candidates with the query filters', async () => {
    const token = await adminToken();
    await request(app.getHttpServer())
      .get('/api/v1/admin/welcome-offer/candidates?take=100&search=ali')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(welcomeOffer.candidates).toHaveBeenCalledWith({ take: 100, search: 'ali' });
  });

  it('grants the offer and reports replays', async () => {
    const token = await adminToken();
    await request(app.getHttpServer())
      .post('/api/v1/admin/welcome-offer/grants/captain1')
      .set('Authorization', `Bearer ${token}`)
      .expect(201)
      .expect((res) => expect(res.body).toMatchObject({ granted: true, alreadyGranted: false }));
    expect(welcomeOffer.grantToCaptain).toHaveBeenCalledWith('captain1', 'admin');

    welcomeOffer.grantToCaptain.mockResolvedValue({
      granted: false,
      reason: 'already_granted',
      grant,
    });
    await request(app.getHttpServer())
      .post('/api/v1/admin/welcome-offer/grants/captain1')
      .set('Authorization', `Bearer ${token}`)
      .expect(201)
      .expect((res) => expect(res.body).toMatchObject({ granted: false, alreadyGranted: true }));
  });

  it('returns 409 when the limit is reached and 400 when disabled', async () => {
    const token = await adminToken();
    welcomeOffer.grantToCaptain.mockResolvedValue({ granted: false, reason: 'limit_reached' });
    await request(app.getHttpServer())
      .post('/api/v1/admin/welcome-offer/grants/captain1')
      .set('Authorization', `Bearer ${token}`)
      .expect(409);

    welcomeOffer.grantToCaptain.mockResolvedValue({ granted: false, reason: 'disabled' });
    await request(app.getHttpServer())
      .post('/api/v1/admin/welcome-offer/grants/captain1')
      .set('Authorization', `Bearer ${token}`)
      .expect(400);
  });

  it('maps unknown and inactive captains to 404/422', async () => {
    const token = await adminToken();
    welcomeOffer.grantToCaptain.mockRejectedValueOnce(new NotFoundException('Captain not found'));
    await request(app.getHttpServer())
      .post('/api/v1/admin/welcome-offer/grants/missing')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);

    welcomeOffer.grantToCaptain.mockRejectedValueOnce(
      new UnprocessableEntityException('Captain is not active'),
    );
    await request(app.getHttpServer())
      .post('/api/v1/admin/welcome-offer/grants/captain1')
      .set('Authorization', `Bearer ${token}`)
      .expect(422);
  });
});
