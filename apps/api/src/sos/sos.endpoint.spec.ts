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
import { AdminSosController } from './admin-sos.controller';
import { SosController } from './sos.controller';
import { SosService } from './sos.service';

describe('SOS endpoints', () => {
  let app: INestApplication;
  let jwt: JwtService;
  const sos = {
    create: jest.fn().mockResolvedValue({ alert: { id: 'sos1' }, delivered: true }),
    cancelByCaptain: jest.fn().mockResolvedValue({ id: 'sos1' }),
    list: jest.fn().mockResolvedValue({ items: [], nextCursor: null }),
    activeCount: jest.fn().mockResolvedValue({ count: 1 }),
    getEmergencySettings: jest
      .fn()
      .mockResolvedValue({ emergencyNumber1: '122', emergencyNumber2: '123' }),
    updateEmergencySettings: jest
      .fn()
      .mockResolvedValue({ emergencyNumber1: '122', emergencyNumber2: '123' }),
    acknowledge: jest.fn().mockResolvedValue({ id: 'sos1' }),
    resolve: jest.fn().mockResolvedValue({ id: 'sos1' }),
    markFalseAlarm: jest.fn().mockResolvedValue({ id: 'sos1' }),
  };

  beforeAll(async () => {
    process.env.JWT_SECRET = 'unit-test-secret';
    const users: Record<string, any> = {
      admin: { id: 'admin', role: 'ADMIN', email: 'a@x.com', name: 'Admin', suspendedAt: null },
      c1: { id: 'c1', role: 'CAPTAIN', email: 'c@x.com', name: 'Captain', suspendedAt: null },
      client: { id: 'client', role: 'CLIENT', email: 'u@x.com', name: 'Client', suspendedAt: null },
    };
    const module = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: 'unit-test-secret' })],
      controllers: [SosController, AdminSosController],
      providers: [
        JwtStrategy,
        RolesGuard,
        AdminPermissionGuard,
        adminAccessTestProvider,
        {
          provide: PrismaService,
          useValue: {
            user: {
              findUnique: jest.fn(async ({ where }: any) => users[where.id]),
            },
          },
        },
        { provide: SosService, useValue: sos },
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

  it('lets a captain raise and cancel an alert', async () => {
    const token = await jwt.signAsync({ sub: 'c1', role: 'CAPTAIN' });
    await request(app.getHttpServer())
      .post('/api/v1/sos')
      .set('Authorization', `Bearer ${token}`)
      .send({ orderId: 'o1', latitude: 30.1, longitude: 31.2 })
      .expect(201)
      .expect((res) => expect(res.body.alert.id).toBe('sos1'));

    expect(sos.create).toHaveBeenCalledWith('c1', {
      orderId: 'o1',
      latitude: 30.1,
      longitude: 31.2,
    });

    await request(app.getHttpServer())
      .post('/api/v1/sos/sos1/cancel')
      .set('Authorization', `Bearer ${token}`)
      .send({ note: 'I am safe' })
      .expect(201);
    expect(sos.cancelByCaptain).toHaveBeenCalledWith('c1', 'sos1', 'I am safe');
  });

  it('rejects clients from raising an SOS alert', async () => {
    const token = await jwt.signAsync({ sub: 'client', role: 'CLIENT' });
    await request(app.getHttpServer())
      .post('/api/v1/sos')
      .set('Authorization', `Bearer ${token}`)
      .send({})
      .expect(403);
  });

  it('protects the admin list and exposes the response actions', async () => {
    await request(app.getHttpServer()).get('/api/v1/admin/sos').expect(401);

    const token = await jwt.signAsync({ sub: 'admin', role: 'ADMIN' });
    await request(app.getHttpServer())
      .get('/api/v1/admin/sos?status=ACTIVE&limit=10')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(sos.list).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'ACTIVE', limit: 10 }),
    );

    await request(app.getHttpServer())
      .post('/api/v1/admin/sos/sos1/acknowledge')
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    expect(sos.acknowledge).toHaveBeenCalledWith('admin', 'sos1');

    await request(app.getHttpServer())
      .post('/api/v1/admin/sos/sos1/resolve')
      .set('Authorization', `Bearer ${token}`)
      .send({ note: 'Reached safely' })
      .expect(201);
    expect(sos.resolve).toHaveBeenCalledWith('admin', 'sos1', 'Reached safely');
  });

  it('validates emergency numbers before saving', async () => {
    const token = await jwt.signAsync({ sub: 'admin', role: 'ADMIN' });
    await request(app.getHttpServer())
      .patch('/api/v1/admin/sos/settings')
      .set('Authorization', `Bearer ${token}`)
      .send({ emergencyNumber1: 'abc', emergencyNumber2: '123' })
      .expect(400);
    expect(sos.updateEmergencySettings).not.toHaveBeenCalled();
  });
});
