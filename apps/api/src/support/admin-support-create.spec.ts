import { INestApplication, ValidationPipe } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { JwtStrategy } from '../auth/jwt.strategy';
import { RolesGuard } from '../auth/roles.guard';
import { ADMIN_SECTION_KEY } from '../admin/admin-access.decorators';
import { AdminAuditInterceptor } from '../admin/admin-audit.interceptor';
import { AdminAuditService } from '../admin/admin-audit.service';
import { AdminAccessService } from '../admin/admin-access.service';
import { ADMIN_SECTION_MAP } from '../admin/admin-sections';
import { AdminPermissionGuard } from '../admin/admin-permission.guard';
import { PrismaService } from '../prisma/prisma.service';
import { AdminSupportController } from './admin-support.controller';
import { SupportService } from './support.service';

describe('Admin support ticket creation (permissions and audit)', () => {
  let app: INestApplication;
  let jwt: JwtService;
  let snapshot: unknown;
  const access = {
    resolve: jest.fn(async () => snapshot),
    auditDenied: jest.fn().mockResolvedValue(undefined),
  };
  const audit = { recordRequest: jest.fn().mockResolvedValue(undefined) };
  const support = {
    adminCreate: jest
      .fn()
      .mockResolvedValue({ id: 't1', status: 'ANSWERED', reused: false }),
    adminList: jest.fn().mockResolvedValue({ items: [], nextCursor: null }),
  };

  beforeAll(async () => {
    process.env.JWT_SECRET = 'unit-test-secret';
    const users: Record<string, any> = {
      admin: {
        id: 'admin',
        role: 'ADMIN',
        email: 'a@x.com',
        name: 'Admin',
        suspendedAt: null,
      },
    };
    const module = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: 'unit-test-secret' })],
      controllers: [AdminSupportController],
      providers: [
        JwtStrategy,
        RolesGuard,
        AdminPermissionGuard,
        { provide: AdminAccessService, useValue: access },
        { provide: AdminAuditService, useValue: audit },
        { provide: APP_INTERCEPTOR, useClass: AdminAuditInterceptor },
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
    snapshot = undefined;
  });

  const body = {
    userId: 'client',
    orderId: 'o1',
    subject: 'Order delay',
    message: 'We are checking this order.',
  };

  const post = (token: string) =>
    request(app.getHttpServer())
      .post('/api/v1/admin/support/tickets')
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  it('rejects a SUPPORT/VIEW admin on the POST endpoint', async () => {
    snapshot = {
      isOwner: false,
      implicitOwner: false,
      disabled: false,
      sections: [{ section: 'SUPPORT', level: 'VIEW' }],
    };
    const token = await jwt.signAsync({ sub: 'admin', role: 'ADMIN' });

    await post(token).expect(403);
    expect(support.adminCreate).not.toHaveBeenCalled();
    expect(access.auditDenied).toHaveBeenCalledTimes(1);
  });

  it('rejects an admin who only holds OPERATIONS/EDIT', async () => {
    snapshot = {
      isOwner: false,
      implicitOwner: false,
      disabled: false,
      sections: [{ section: 'OPERATIONS', level: 'EDIT' }],
    };
    const token = await jwt.signAsync({ sub: 'admin', role: 'ADMIN' });

    await post(token).expect(403);
    expect(support.adminCreate).not.toHaveBeenCalled();
  });

  it('accepts SUPPORT/EDIT and records a successful audit entry', async () => {
    snapshot = {
      isOwner: false,
      implicitOwner: false,
      disabled: false,
      sections: [{ section: 'SUPPORT', level: 'EDIT' }],
    };
    const token = await jwt.signAsync({ sub: 'admin', role: 'ADMIN' });

    await post(token).expect(201).expect((res) => {
      expect(res.body).toEqual({
        id: 't1',
        status: 'ANSWERED',
        reused: false,
      });
    });

    expect(support.adminCreate).toHaveBeenCalledWith('admin', body);
    expect(audit.recordRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        originalUrl: '/api/v1/admin/support/tickets',
        user: expect.objectContaining({ id: 'admin' }),
      }),
      { statusCode: 201, outcome: 'SUCCESS' },
    );
  });

  it('registers the create route in the admin section map and decorates it as SUPPORT', () => {
    expect(ADMIN_SECTION_MAP['AdminSupportController.create']).toEqual({
      kind: 'section',
      section: 'SUPPORT',
    });
    expect(
      Reflect.getMetadata(
        ADMIN_SECTION_KEY,
        AdminSupportController.prototype.create,
      ),
    ).toBe('SUPPORT');
  });
});
