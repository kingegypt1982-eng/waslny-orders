import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { JwtStrategy } from '../auth/jwt.strategy';
import { PrismaService } from '../prisma/prisma.service';
import { FcmService } from '../firebase/fcm.service';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

describe('Device token endpoints', () => {
  let app: INestApplication;
  let jwt: JwtService;
  const notifications = {
    list: jest.fn().mockResolvedValue([]),
    unreadCount: jest.fn().mockResolvedValue({ count: 0 }),
    markAllRead: jest.fn().mockResolvedValue({ count: 0 }),
    markRead: jest.fn().mockResolvedValue({ count: 1 }),
  };
  const fcm = {
    registerFcmToken: jest.fn().mockResolvedValue(undefined),
    clearFcmToken: jest.fn().mockResolvedValue(undefined),
    isDeviceTokenRegistered: jest.fn().mockResolvedValue(true),
    sendTestTripAlert: jest.fn().mockResolvedValue({ sent: true }),
  };

  beforeAll(async () => {
    process.env.JWT_SECRET = 'unit-test-secret';
    const users: Record<string, any> = {
      client: {
        id: 'client',
        role: 'CLIENT',
        email: 'u@x.com',
        name: 'Client',
        suspendedAt: null,
      },
      captain: {
        id: 'captain',
        role: 'CAPTAIN',
        email: 'c@x.com',
        name: 'Captain',
        suspendedAt: null,
      },
    };
    const module = await Test.createTestingModule({
      imports: [
        PassportModule,
        JwtModule.register({ secret: 'unit-test-secret' }),
      ],
      controllers: [NotificationsController],
      providers: [
        JwtStrategy,
        {
          provide: PrismaService,
          useValue: {
            user: {
              findUnique: jest.fn(async ({ where }: any) => users[where.id]),
            },
          },
        },
        { provide: NotificationsService, useValue: notifications },
        { provide: FcmService, useValue: fcm },
      ],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
      }),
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

  it('registers and clears a device token for a client', async () => {
    const token = await jwt.signAsync({ sub: 'client', role: 'CLIENT' });

    await request(app.getHttpServer())
      .post('/api/v1/notifications/device-token')
      .set('Authorization', `Bearer ${token}`)
      .send({ token: ' device-1 ', platform: 'android' })
      .expect(201);
    expect(fcm.registerFcmToken).toHaveBeenCalledWith(
      'client',
      'device-1',
      'android',
    );

    await request(app.getHttpServer())
      .post('/api/v1/notifications/device-token/clear')
      .set('Authorization', `Bearer ${token}`)
      .send({ token: 'device-1' })
      .expect(201);
    expect(fcm.clearFcmToken).toHaveBeenCalledWith('client', 'device-1');
  });

  it('works for captains too and rejects an empty token', async () => {
    const token = await jwt.signAsync({ sub: 'captain', role: 'CAPTAIN' });

    await request(app.getHttpServer())
      .post('/api/v1/notifications/device-token')
      .set('Authorization', `Bearer ${token}`)
      .send({ token: '   ' })
      .expect(400);
    expect(fcm.registerFcmToken).not.toHaveBeenCalled();

    await request(app.getHttpServer())
      .post('/api/v1/notifications/device-token')
      .set('Authorization', `Bearer ${token}`)
      .send({ token: 'device-2' })
      .expect(201);
    expect(fcm.registerFcmToken).toHaveBeenCalledWith(
      'captain',
      'device-2',
      undefined,
    );
  });

  it('reports whether the current device token is registered', async () => {
    const token = await jwt.signAsync({ sub: 'client', role: 'CLIENT' });

    await request(app.getHttpServer())
      .post('/api/v1/notifications/device-token/status')
      .set('Authorization', `Bearer ${token}`)
      .send({ token: ' device-1 ' })
      .expect(201)
      .expect({ registered: true });
    expect(fcm.isDeviceTokenRegistered).toHaveBeenCalledWith(
      'client',
      'device-1',
    );

    await request(app.getHttpServer())
      .post('/api/v1/notifications/device-token/status')
      .set('Authorization', `Bearer ${token}`)
      .send({ token: '   ' })
      .expect(400);
  });

  it('sends a diagnostic trip alert for the signed-in captain', async () => {
    const token = await jwt.signAsync({ sub: 'captain', role: 'CAPTAIN' });

    await request(app.getHttpServer())
      .post('/api/v1/notifications/test-trip-alert')
      .set('Authorization', `Bearer ${token}`)
      .expect(201)
      .expect({ sent: true });
    expect(fcm.sendTestTripAlert).toHaveBeenCalledWith('captain');
  });

  it('requires authentication', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/notifications/device-token')
      .send({ token: 'device-1' })
      .expect(401);
  });
});
