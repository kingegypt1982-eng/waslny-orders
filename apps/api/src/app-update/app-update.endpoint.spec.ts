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
import { AdminAppUpdateController } from './admin-app-update.controller';
import { AppUpdateController } from './app-update.controller';
import { AppUpdateService } from './app-update.service';
import { PublicAppDownloadController } from './public-app-download.controller';

describe('App update endpoints', () => {
  let app: INestApplication;
  let jwt: JwtService;
  const appUpdate = {
    getVersion: jest.fn().mockResolvedValue({ latestVersion: '1.0.3' }),
    getPublicSettings: jest
      .fn()
      .mockResolvedValue({ emergencyNumber1: '122', emergencyNumber2: '123' }),
    getAdminOverview: jest.fn().mockResolvedValue({ settings: {} }),
    audience: jest.fn().mockResolvedValue({ deviceTokens: 0 }),
    updateSettings: jest.fn().mockResolvedValue({ latestVersion: '1.0.3' }),
    broadcast: jest.fn().mockResolvedValue({ broadcast: { id: 'b1' } }),
    recordDownload: jest.fn().mockResolvedValue({
      downloadUrl: 'https://files.supabase.co/app.apk',
      device: 'android',
    }),
    getDownloadStats: jest.fn().mockResolvedValue({
      total: 3,
      today: 1,
      last7Days: 2,
      bySource: { website: 2, qr: 1, update: 0, other: 0 },
      byDevice: { android: 3, ios: 0, desktop: 0, other: 0 },
    }),
  };

  beforeAll(async () => {
    process.env.JWT_SECRET = 'unit-test-secret';
    const users: Record<string, any> = {
      admin: { id: 'admin', role: 'ADMIN', email: 'a@x.com', name: 'Admin', suspendedAt: null },
      client: { id: 'client', role: 'CLIENT', email: 'c@x.com', name: 'Client', suspendedAt: null },
    };
    const module = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: 'unit-test-secret' })],
      controllers: [AppUpdateController, PublicAppDownloadController, AdminAppUpdateController],
      providers: [
        JwtStrategy,
        RolesGuard,
        AdminPermissionGuard,
        adminAccessTestProvider,
        { provide: PrismaService, useValue: { user: { findUnique: jest.fn(async ({ where }: any) => users[where.id]) } } },
        { provide: AppUpdateService, useValue: appUpdate },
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

  it('serves GET /app/version publicly', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/app/version?version=1.0.0&platform=android')
      .expect(200)
      .expect((res) => expect(res.body.latestVersion).toBe('1.0.3'));
    expect(appUpdate.getVersion).toHaveBeenCalledWith('1.0.0', 'android');
  });

  it('serves emergency numbers publicly with 122/123 defaults', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/app/settings')
      .expect(200)
      .expect((res) =>
        expect(res.body).toEqual({
          emergencyNumber1: '122',
          emergencyNumber2: '123',
        }),
      );
  });

  it('rejects anonymous and non-admin callers from admin routes', async () => {
    await request(app.getHttpServer()).get('/api/v1/admin/app-update').expect(401);
    const token = await jwt.signAsync({ sub: 'client', role: 'CLIENT' });
    await request(app.getHttpServer())
      .get('/api/v1/admin/app-update')
      .set('Authorization', `Bearer ${token}`)
      .expect(403);
  });

  it('records a public download click and redirects to the APK', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/public/app/download?source=website')
      .set(
        'User-Agent',
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36',
      )
      .expect(302)
      .expect('Location', 'https://files.supabase.co/app.apk')
      .expect('Cache-Control', 'no-store');

    expect(appUpdate.recordDownload).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'website',
        userAgent: expect.stringContaining('Android'),
      }),
    );
  });

  it('answers iOS visitors without redirecting to the APK', async () => {
    appUpdate.recordDownload.mockResolvedValueOnce({
      downloadUrl: 'https://files.supabase.co/app.apk',
      device: 'ios',
    });

    const response = await request(app.getHttpServer())
      .get('/api/v1/public/app/download?source=qr')
      .set(
        'User-Agent',
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X)',
      )
      .expect(200);

    expect(response.headers.location).toBeUndefined();
    expect(response.text).toContain('لأندرويد');
    expect(response.text).not.toContain('app.apk');
  });

  it('returns 503 when no safe download link is configured', async () => {
    appUpdate.recordDownload.mockResolvedValueOnce({
      downloadUrl: null,
      device: 'android',
    });

    const response = await request(app.getHttpServer())
      .get('/api/v1/public/app/download?source=update')
      .expect(503);

    expect(response.headers.location).toBeUndefined();
    expect(response.text).toContain('تعذر تحميل التطبيق');
  });

  it('exposes the download counters to admins only', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/admin/app-update/downloads')
      .expect(401);

    const token = await jwt.signAsync({ sub: 'admin', role: 'ADMIN' });
    await request(app.getHttpServer())
      .get('/api/v1/admin/app-update/downloads')
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect((res) => {
        expect(res.body.total).toBe(3);
        expect(res.body.byDevice.android).toBe(3);
      });
  });

  it('lets an admin read the overview and broadcast', async () => {
    const token = await jwt.signAsync({ sub: 'admin', role: 'ADMIN' });
    await request(app.getHttpServer())
      .get('/api/v1/admin/app-update')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/v1/admin/app-update/broadcast')
      .set('Authorization', `Bearer ${token}`)
      .expect(201)
      .expect((res) => expect(res.body.broadcast.id).toBe('b1'));
    expect(appUpdate.broadcast).toHaveBeenCalledWith('admin');
  });
});
