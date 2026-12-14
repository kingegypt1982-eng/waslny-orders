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
import { AdminSupportController } from './admin-support.controller';
import { SupportController } from './support.controller';
import { SupportService } from './support.service';

describe('Support ticket endpoints', () => {
  let app: INestApplication;
  let jwt: JwtService;
  const support = {
    create: jest.fn().mockResolvedValue({ id: 't1', subject: 'Help' }),
    listMine: jest.fn().mockResolvedValue({ items: [], nextCursor: null }),
    getMine: jest.fn().mockResolvedValue({ id: 't1', messages: [] }),
    reply: jest.fn().mockResolvedValue({ id: 'm1', body: 'Thanks' }),
    adminList: jest.fn().mockResolvedValue({ items: [], nextCursor: null }),
    adminCreate: jest
      .fn()
      .mockResolvedValue({ id: 't1', status: 'ANSWERED', reused: false }),
    adminGet: jest.fn().mockResolvedValue({ id: 't1', messages: [] }),
    adminReply: jest.fn().mockResolvedValue({ id: 't1', status: 'ANSWERED' }),
    setStatus: jest.fn().mockResolvedValue({ id: 't1', status: 'CLOSED' }),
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
      controllers: [SupportController, AdminSupportController],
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
        { provide: SupportService, useValue: support },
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

  it('creates a ticket for the signed-in client and trims the body', async () => {
    const token = await jwt.signAsync({ sub: 'client', role: 'CLIENT' });
    await request(app.getHttpServer())
      .post('/api/v1/support/tickets')
      .set('Authorization', `Bearer ${token}`)
      .send({
        category: 'PAYMENT',
        subject: '  Wrong wallet balance  ',
        body: '  I was charged twice.  ',
        orderId: 'o1',
      })
      .expect(201);

    expect(support.create).toHaveBeenCalledWith('client', {
      category: 'PAYMENT',
      subject: 'Wrong wallet balance',
      body: 'I was charged twice.',
      orderId: 'o1',
    });
  });

  it('rejects an unknown category and an over-long subject', async () => {
    const token = await jwt.signAsync({ sub: 'client', role: 'CLIENT' });
    await request(app.getHttpServer())
      .post('/api/v1/support/tickets')
      .set('Authorization', `Bearer ${token}`)
      .send({ category: 'REFUND', subject: 'Hello', body: 'Hi' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/support/tickets')
      .set('Authorization', `Bearer ${token}`)
      .send({ category: 'OTHER', subject: 'x'.repeat(121), body: 'Hi' })
      .expect(400);

    expect(support.create).not.toHaveBeenCalled();
  });

  it('lists only the caller tickets with pagination', async () => {
    const token = await jwt.signAsync({ sub: 'c1', role: 'CAPTAIN' });
    await request(app.getHttpServer())
      .get('/api/v1/support/tickets?limit=10&cursor=t0')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(support.listMine).toHaveBeenCalledWith(
      'c1',
      expect.objectContaining({ limit: 10, cursor: 't0' }),
    );

    await request(app.getHttpServer())
      .get('/api/v1/support/tickets/t1')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(support.getMine).toHaveBeenCalledWith('c1', 't1');
  });

  it('lets the owner reply and rejects an empty reply', async () => {
    const token = await jwt.signAsync({ sub: 'client', role: 'CLIENT' });
    await request(app.getHttpServer())
      .post('/api/v1/support/tickets/t1/messages')
      .set('Authorization', `Bearer ${token}`)
      .send({ body: '  Any update?  ' })
      .expect(201);
    expect(support.reply).toHaveBeenCalledWith('client', 't1', 'Any update?');

    await request(app.getHttpServer())
      .post('/api/v1/support/tickets/t1/messages')
      .set('Authorization', `Bearer ${token}`)
      .send({ body: '   ' })
      .expect(400);
  });

  it('blocks clients from every admin support route', async () => {
    const token = await jwt.signAsync({ sub: 'client', role: 'CLIENT' });
    await request(app.getHttpServer())
      .get('/api/v1/admin/support/tickets')
      .set('Authorization', `Bearer ${token}`)
      .expect(403);
    await request(app.getHttpServer())
      .post('/api/v1/admin/support/tickets/t1/reply')
      .set('Authorization', `Bearer ${token}`)
      .send({ body: 'Hi' })
      .expect(403);
    expect(support.adminList).not.toHaveBeenCalled();
  });

  it('lets an admin open a support ticket for a user', async () => {
    const token = await jwt.signAsync({ sub: 'admin', role: 'ADMIN' });
    const body = {
      userId: 'client',
      orderId: 'o1',
      category: 'TRIP',
      subject: '  Order delay  ',
      message: '  We are checking this order.  ',
    };
    await request(app.getHttpServer())
      .post('/api/v1/admin/support/tickets')
      .set('Authorization', `Bearer ${token}`)
      .send(body)
      .expect(201)
      .expect((res) =>
        expect(res.body).toEqual({
          id: 't1',
          status: 'ANSWERED',
          reused: false,
        }),
      );

    expect(support.adminCreate).toHaveBeenCalledWith('admin', {
      userId: 'client',
      orderId: 'o1',
      category: 'TRIP',
      subject: 'Order delay',
      message: 'We are checking this order.',
    });
  });

  it('validates the admin ticket body', async () => {
    const token = await jwt.signAsync({ sub: 'admin', role: 'ADMIN' });
    await request(app.getHttpServer())
      .post('/api/v1/admin/support/tickets')
      .set('Authorization', `Bearer ${token}`)
      .send({ userId: 'client', subject: 'ab', message: '' })
      .expect(400);
    expect(support.adminCreate).not.toHaveBeenCalled();
  });

  it('filters, replies, closes and reopens as an admin', async () => {
    await request(app.getHttpServer()).get('/api/v1/admin/support/tickets').expect(401);

    const token = await jwt.signAsync({ sub: 'admin', role: 'ADMIN' });
    await request(app.getHttpServer())
      .get('/api/v1/admin/support/tickets?status=OPEN&search=wallet&limit=25')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(support.adminList).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'OPEN', search: 'wallet', limit: 25 }),
    );

    await request(app.getHttpServer())
      .get('/api/v1/admin/support/tickets/t1')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(support.adminGet).toHaveBeenCalledWith('t1');

    await request(app.getHttpServer())
      .post('/api/v1/admin/support/tickets/t1/reply')
      .set('Authorization', `Bearer ${token}`)
      .send({ body: 'We fixed it.' })
      .expect(201);
    expect(support.adminReply).toHaveBeenCalledWith('admin', 't1', 'We fixed it.');

    await request(app.getHttpServer())
      .post('/api/v1/admin/support/tickets/t1/close')
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    expect(support.setStatus).toHaveBeenCalledWith('t1', 'CLOSED');

    await request(app.getHttpServer())
      .post('/api/v1/admin/support/tickets/t1/reopen')
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    expect(support.setStatus).toHaveBeenCalledWith('t1', 'OPEN');
  });
});
