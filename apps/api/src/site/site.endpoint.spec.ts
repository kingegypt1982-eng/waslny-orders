import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { JwtStrategy } from '../auth/jwt.strategy';
import { RolesGuard } from '../auth/roles.guard';
import { AdminPermissionGuard } from '../admin/admin-permission.guard';
import { adminAccessTestProvider } from '../admin/testing/admin-access.provider';
import { PrismaService } from '../prisma/prisma.service';
import { AdminSiteController } from './admin-site.controller';
import { PublicSiteController } from './public-site.controller';
import { SiteLeadsService } from './site-leads.service';
import { SiteSettingsService } from './site-settings.service';

describe('Public site endpoints', () => {
  let app: INestApplication;
  let jwt: JwtService;
  const settings = {
    getPublicSettings: jest.fn().mockResolvedValue({
      facebookUrl: 'https://facebook.com/wasalny',
      whatsappNumber: '201012345678',
    }),
    getAdminSettings: jest.fn().mockResolvedValue({ id: 'default' }),
    saveSettings: jest.fn().mockResolvedValue({ id: 'default' }),
  };
  const leads = {
    create: jest.fn().mockResolvedValue({ ok: true }),
    list: jest.fn().mockResolvedValue({ items: [], total: 0, take: 25, skip: 0 }),
    update: jest.fn().mockResolvedValue({ id: 'lead-1' }),
    remove: jest.fn().mockResolvedValue({ deleted: true }),
    exportCsv: jest.fn().mockResolvedValue('\uFEFFid,type\r\nlead-1,COURIER\r\n'),
  };

  beforeAll(async () => {
    process.env.JWT_SECRET = 'unit-test-secret';
    const users: Record<string, any> = {
      admin: { id: 'admin', role: 'ADMIN', email: 'a@x.com', name: 'Admin', suspendedAt: null },
      client: { id: 'client', role: 'CLIENT', email: 'c@x.com', name: 'Client', suspendedAt: null },
    };
    const module = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: 'unit-test-secret' })],
      controllers: [PublicSiteController, AdminSiteController],
      providers: [
        JwtStrategy,
        RolesGuard,
        AdminPermissionGuard,
        adminAccessTestProvider,
        {
          provide: PrismaService,
          useValue: {
            user: { findUnique: jest.fn(async ({ where }: any) => users[where.id]) },
          },
        },
        { provide: SiteSettingsService, useValue: settings },
        { provide: SiteLeadsService, useValue: leads },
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

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  const validLead = {
    type: 'COURIER',
    name: '  Ali Hassan  ',
    phone: '01012345678',
    city: '  Cairo ',
    vehicleType: ' BIKE ',
    notes: '  Call after 6pm  ',
    consent: true,
  };

  it('serves public settings with a short cache window', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/public/site-settings')
      .expect(200)
      .expect('Cache-Control', 'public, max-age=60, stale-while-revalidate=300')
      .expect((res) => {
        expect(res.body).toEqual({
          facebookUrl: 'https://facebook.com/wasalny',
          whatsappNumber: '201012345678',
        });
        expect(res.body).not.toHaveProperty('id');
        expect(res.body).not.toHaveProperty('updatedAt');
      });
  });

  it('creates a lead with trimmed/normalized values', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/public/leads')
      .send(validLead)
      .expect(201)
      .expect({ ok: true });

    expect(leads.create).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'COURIER',
        name: 'Ali Hassan',
        phone: '+201012345678',
        city: 'Cairo',
        vehicleType: 'BIKE',
        notes: 'Call after 6pm',
        consent: true,
      }),
    );
  });

  it('passes the honeypot through without rejecting the request', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/public/leads')
      .send({ ...validLead, honeypot: 'http://bot.example' })
      .expect(201)
      .expect({ ok: true });
    expect(leads.create).toHaveBeenCalledWith(
      expect.objectContaining({ honeypot: 'http://bot.example' }),
    );
  });

  it.each([
    ['short name', { name: 'A' }],
    ['bad phone', { phone: '12345' }],
    ['missing city', { city: 'x' }],
    ['consent false', { consent: false }],
    ['missing consent', { consent: undefined }],
    ['long notes', { notes: 'x'.repeat(501) }],
    ['unknown lead type', { type: 'ADMIN' }],
  ])('rejects %s with Arabic validation text', async (_label, patch) => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/public/leads')
      .send({ ...validLead, ...patch })
      .expect(400);
    expect(Array.isArray(response.body.message)).toBe(true);
    expect(leads.create).not.toHaveBeenCalled();
  });

  it('returns 401/403 for anonymous and non-admin lead access', async () => {
    await request(app.getHttpServer()).get('/api/v1/admin/leads').expect(401);

    const token = await jwt.signAsync({ sub: 'client', role: 'CLIENT' });
    await request(app.getHttpServer())
      .get('/api/v1/admin/leads')
      .set('Authorization', `Bearer ${token}`)
      .expect(403);

    await request(app.getHttpServer())
      .put('/api/v1/admin/site-settings')
      .set('Authorization', `Bearer ${token}`)
      .send({})
      .expect(403);
    expect(leads.list).not.toHaveBeenCalled();
  });

  it('lets an admin manage settings and leads', async () => {
    const token = await jwt.signAsync({ sub: 'admin', role: 'ADMIN' });
    const auth = { Authorization: `Bearer ${token}` };

    await request(app.getHttpServer())
      .get('/api/v1/admin/site-settings')
      .set(auth)
      .expect(200)
      .expect('Cache-Control', 'no-store');

    await request(app.getHttpServer())
      .put('/api/v1/admin/site-settings')
      .set(auth)
      .send({
        facebookUrl: 'https://facebook.com/wasalny',
        whatsappNumber: '+201012345678',
        supportEmail: 'hello@wasalny.app',
      })
      .expect(200);
    expect(settings.saveSettings).toHaveBeenCalledWith({
      facebookUrl: 'https://facebook.com/wasalny',
      whatsappNumber: '+201012345678',
      supportEmail: 'hello@wasalny.app',
    });

    await request(app.getHttpServer())
      .get('/api/v1/admin/leads?type=COURIER&status=NEW&search=ali&take=10&skip=5')
      .set(auth)
      .expect(200);
    expect(leads.list).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'COURIER',
        status: 'NEW',
        search: 'ali',
        take: 10,
        skip: 5,
      }),
    );

    await request(app.getHttpServer())
      .patch('/api/v1/admin/leads/lead-1')
      .set(auth)
      .send({ status: 'CONTACTED', adminNote: '  called  ' })
      .expect(200);
    expect(leads.update).toHaveBeenCalledWith('lead-1', {
      status: 'CONTACTED',
      adminNote: 'called',
    });

    await request(app.getHttpServer())
      .delete('/api/v1/admin/leads/lead-1')
      .set(auth)
      .expect(200)
      .expect({ deleted: true });

    const csv = await request(app.getHttpServer())
      .get('/api/v1/admin/leads/export')
      .set(auth)
      .expect(200)
      .expect('Content-Type', /text\/csv/);
    expect(csv.headers['content-disposition']).toContain('site-leads.csv');
    expect(csv.text).toContain('lead-1,COURIER');
  });

  it('rejects invalid admin settings input', async () => {
    const token = await jwt.signAsync({ sub: 'admin', role: 'ADMIN' });
    await request(app.getHttpServer())
      .put('/api/v1/admin/site-settings')
      .set('Authorization', `Bearer ${token}`)
      .send({ supportEmail: 'not-an-email' })
      .expect(400);
    expect(settings.saveSettings).not.toHaveBeenCalled();
  });
});
