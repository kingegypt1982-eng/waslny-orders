import { INestApplication } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { AdminController } from '../admin/admin.controller';
import { AdminService } from '../admin/admin.service';
import { AdminNotificationsService } from '../admin-notifications/admin-notifications.service';
import { JwtStrategy } from '../auth/jwt.strategy';
import { RolesGuard } from '../auth/roles.guard';
import { AdminPermissionGuard } from '../admin/admin-permission.guard';
import { adminAccessTestProvider } from '../admin/testing/admin-access.provider';
import { FcmService } from '../firebase/fcm.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.module';
import { StorageService } from '../storage/storage.service';
import { TopUpsService } from '../topups/topups.service';
import { CaptainsController } from './captains.controller';
import { NationalIdCryptoService } from './national-id-crypto.service';

// Every request spins up a fresh supertest listener; the added document-review
// routes make these authorization checks exceed Jest's 5s default on CI.
jest.setTimeout(30000);

describe('Captain document endpoints authorization', () => {
  let app: INestApplication;
  let jwt: JwtService;

  beforeAll(async () => {
    process.env.JWT_SECRET = 'unit-test-secret';
    const users: Record<string, any> = {
      admin: { id: 'admin', role: 'ADMIN', email: 'a@x.com', name: 'Admin', suspendedAt: null },
      captain: { id: 'captain', role: 'CAPTAIN', email: 'c@x.com', name: 'Captain', suspendedAt: null },
      client: { id: 'client', role: 'CLIENT', email: 'u@x.com', name: 'Client', suspendedAt: null },
    };

    const module = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: 'unit-test-secret' })],
      controllers: [CaptainsController, AdminController],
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
        { provide: RedisService, useValue: {} },
        { provide: NationalIdCryptoService, useValue: {} },
        { provide: FcmService, useValue: {} },
        { provide: StorageService, useValue: {} },
        { provide: AdminService, useValue: {} },
        { provide: AdminNotificationsService, useValue: {} },
        { provide: TopUpsService, useValue: {} },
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

  async function token(id: string): Promise<string> {
    return jwt.signAsync({ sub: id, role: 'CLIENT' });
  }

  it('rejects unauthenticated document requests with 401', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/captains/me/documents/profile-photo')
      .expect(401);
    await request(app.getHttpServer())
      .post('/api/v1/captains/documents/identity')
      .expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/admin/captains/u1/documents/identity')
      .expect(401);
    await request(app.getHttpServer())
      .post('/api/v1/admin/captains/u1/documents/identity/request-reupload')
      .expect(401);
    await request(app.getHttpServer())
      .post('/api/v1/admin/captains/u1/documents/identity/accept')
      .expect(401);
  });

  it('rejects a client or admin on captain routes with 403', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/captains/me/documents/profile-photo')
      .set('Authorization', `Bearer ${await token('client')}`)
      .expect(403);
    await request(app.getHttpServer())
      .post('/api/v1/captains/documents/identity')
      .set('Authorization', `Bearer ${await token('admin')}`)
      .expect(403);
  });

  it('rejects captains and clients on admin document routes with 403', async () => {
    for (const id of ['captain', 'client']) {
      await request(app.getHttpServer())
        .get('/api/v1/admin/captains/u1/documents/identity')
        .set('Authorization', `Bearer ${await token(id)}`)
        .expect(403);
      await request(app.getHttpServer())
        .post('/api/v1/admin/captains/u1/documents/identity/request-reupload')
        .set('Authorization', `Bearer ${await token(id)}`)
        .send({ reason: 'Blurry image' })
        .expect(403);
      await request(app.getHttpServer())
        .post('/api/v1/admin/captains/u1/documents/identity/accept')
        .set('Authorization', `Bearer ${await token(id)}`)
        .expect(403);
    }
  });
});
