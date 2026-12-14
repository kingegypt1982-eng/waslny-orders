import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { JwtStrategy } from '../auth/jwt.strategy';
import { RolesGuard } from '../auth/roles.guard';
import { PrismaService } from '../prisma/prisma.service';
import { AdminAccessService } from './admin-access.service';
import { AdminPermissionGuard } from './admin-permission.guard';
import { AdminTeamController } from './admin-team.controller';
import { AdminTeamService } from './admin-team.service';

describe('Admin team endpoints', () => {
  let app: INestApplication;
  let jwt: JwtService;

  const team = {
    list: jest.fn().mockResolvedValue({ items: [] }),
    create: jest.fn().mockResolvedValue({ userId: 'new', isOwner: false }),
    update: jest.fn().mockResolvedValue({ userId: 'u2', isOwner: false }),
    resetPassword: jest.fn().mockResolvedValue({ userId: 'u2', reset: true }),
    auditLog: jest.fn().mockResolvedValue({ items: [], nextCursor: null }),
  };

  const access = {
    resolve: jest.fn(),
    auditDenied: jest.fn().mockResolvedValue(undefined),
  };

  const users: Record<string, any> = {
    owner: { id: 'owner', role: 'ADMIN', email: 'o@x.com', name: 'Owner', suspendedAt: null },
    scoped: { id: 'scoped', role: 'ADMIN', email: 's@x.com', name: 'Scoped', suspendedAt: null },
    disabled: { id: 'disabled', role: 'ADMIN', email: 'd@x.com', name: 'Disabled', suspendedAt: null },
    client: { id: 'client', role: 'CLIENT', email: 'c@x.com', name: 'Client', suspendedAt: null },
  };

  const snapshots: Record<string, any> = {
    owner: { isOwner: true, implicitOwner: false, disabled: false, sections: [] },
    scoped: {
      isOwner: false,
      implicitOwner: false,
      disabled: false,
      sections: [
        { section: 'SUPPORT', level: 'VIEW' },
        { section: 'FINANCE', level: 'EDIT' },
      ],
    },
    disabled: { isOwner: false, implicitOwner: false, disabled: true, sections: [] },
  };

  beforeAll(async () => {
    process.env.JWT_SECRET = 'unit-test-secret';
    access.resolve.mockImplementation(async (id: string) => snapshots[id]);

    const module = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: 'unit-test-secret' })],
      controllers: [AdminTeamController],
      providers: [
        JwtStrategy,
        RolesGuard,
        AdminPermissionGuard,
        { provide: AdminAccessService, useValue: access },
        { provide: AdminTeamService, useValue: team },
        { provide: PrismaService, useValue: { user: { findUnique: jest.fn(async ({ where }: any) => users[where.id]) } } },
      ],
    }).compile();

    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    jwt = module.get(JwtService);
  });

  afterAll(async () => {
    await app?.close();
  });

  const tokenFor = (id: string) => jwt.signAsync({ sub: id, role: users[id].role });

  it('requires authentication', async () => {
    await request(app.getHttpServer()).get('/api/v1/admin/me').expect(401);
  });

  it('lets any active admin read their own effective access', async () => {
    const token = await tokenFor('scoped');

    const response = await request(app.getHttpServer())
      .get('/api/v1/admin/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(response.body).toEqual({
      role: 'ADMIN',
      isOwner: false,
      implicitOwner: false,
      disabled: false,
      sections: [
        { section: 'SUPPORT', level: 'VIEW' },
        { section: 'FINANCE', level: 'EDIT' },
      ],
    });
  });

  it('rejects a disabled admin with the Arabic message and audits it', async () => {
    const token = await tokenFor('disabled');

    const response = await request(app.getHttpServer())
      .get('/api/v1/admin/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(403);

    expect(response.body).toMatchObject({
      code: 'ADMIN_DISABLED',
      message: expect.stringContaining('تم تعطيل'),
    });
    expect(access.auditDenied).toHaveBeenCalled();
  });

  it('denies team management to a non-owner admin, even with sections', async () => {
    const token = await tokenFor('scoped');

    const response = await request(app.getHttpServer())
      .get('/api/v1/admin/admins')
      .set('Authorization', `Bearer ${token}`)
      .expect(403);

    expect(response.body).toMatchObject({ code: 'ADMIN_FORBIDDEN' });
    expect(team.list).not.toHaveBeenCalled();
  });

  it('denies the audit log to a non-owner admin', async () => {
    const token = await tokenFor('scoped');

    await request(app.getHttpServer())
      .get('/api/v1/admin/audit-log')
      .set('Authorization', `Bearer ${token}`)
      .expect(403);
    expect(team.auditLog).not.toHaveBeenCalled();
  });

  it('lets the owner list admins with derived access', async () => {
    const token = await tokenFor('owner');

    await request(app.getHttpServer())
      .get('/api/v1/admin/admins')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(team.list).toHaveBeenCalled();
  });

  it('lets the owner create an admin and validates the payload', async () => {
    const token = await tokenFor('owner');
    const body = {
      name: 'New Admin',
      email: 'new@example.com',
      password: 'a-very-long-password',
      sections: [{ section: 'SUPPORT', level: 'VIEW' }],
    };

    await request(app.getHttpServer())
      .post('/api/v1/admin/admins')
      .set('Authorization', `Bearer ${token}`)
      .send(body)
      .expect(201);

    expect(team.create).toHaveBeenCalledWith('owner', expect.objectContaining({
      email: 'new@example.com',
      sections: [{ section: 'SUPPORT', level: 'VIEW' }],
    }));

    await request(app.getHttpServer())
      .post('/api/v1/admin/admins')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...body, password: 'short' })
      .expect(400);
  });

  it('lets the owner update sections/active state and reset a password', async () => {
    const token = await tokenFor('owner');

    await request(app.getHttpServer())
      .patch('/api/v1/admin/admins/u2')
      .set('Authorization', `Bearer ${token}`)
      .send({ disabled: true, sections: [{ section: 'FINANCE', level: 'EDIT' }] })
      .expect(200);

    expect(team.update).toHaveBeenCalledWith(
      'owner',
      'u2',
      expect.objectContaining({ disabled: true }),
    );

    await request(app.getHttpServer())
      .post('/api/v1/admin/admins/u2/reset-password')
      .set('Authorization', `Bearer ${token}`)
      .send({ password: 'another-long-password' })
      .expect(201);

    expect(team.resetPassword).toHaveBeenCalledWith('u2', 'another-long-password');
    const response = await request(app.getHttpServer())
      .post('/api/v1/admin/admins/u2/reset-password')
      .set('Authorization', `Bearer ${token}`)
      .send({ password: 'another-long-password' })
      .expect(201);
    expect(JSON.stringify(response.body)).not.toContain('another-long-password');
  });

  it('passes audit-log filters through to the service', async () => {
    const token = await tokenFor('owner');

    await request(app.getHttpServer())
      .get('/api/v1/admin/audit-log?outcome=DENIED&limit=10')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(team.auditLog).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'DENIED', limit: 10 }),
    );
  });

  it('rejects a client token with 403', async () => {
    const token = await tokenFor('client');

    await request(app.getHttpServer())
      .get('/api/v1/admin/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(403);
  });
});
