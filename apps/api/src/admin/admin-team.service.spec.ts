import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { AdminAccessLevel, AdminAuditOutcome, AdminSection } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { AdminTeamService } from './admin-team.service';

jest.mock('bcrypt', () => ({
  hash: jest.fn(async () => '$2b$12$mocked-hash'),
  compare: jest.fn(),
}));

describe('AdminTeamService', () => {
  const prisma = {
    user: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    },
    adminProfile: {
      create: jest.fn(),
      update: jest.fn(),
    },
    adminSectionAccess: {
      deleteMany: jest.fn(),
      createMany: jest.fn(),
    },
    adminAuditLog: {
      groupBy: jest.fn().mockResolvedValue([]),
      findMany: jest.fn(),
    },
    $transaction: jest.fn(),
  };
  const service = new AdminTeamService(prisma as unknown as PrismaService);

  const viewRow = (overrides: Record<string, unknown> = {}) => ({
    id: 'u2',
    name: 'Second Owner',
    email: 'second@example.com',
    suspendedAt: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    adminProfile: {
      isOwner: false,
      disabledAt: null,
      sections: [],
    },
    ...overrides,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation(async (callback: any) => callback(prisma));
    prisma.adminProfile.create.mockResolvedValue({ id: 'p2' });
    prisma.adminProfile.update.mockResolvedValue({});
    prisma.adminSectionAccess.deleteMany.mockResolvedValue({ count: 0 });
    prisma.adminSectionAccess.createMany.mockResolvedValue({ count: 0 });
    prisma.adminAuditLog.groupBy.mockResolvedValue([]);
  });

  describe('create', () => {
    it('rejects a duplicate email', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'existing', role: 'CLIENT' });

      await expect(
        service.create('a1', {
          name: 'New Admin',
          email: 'New@Example.com',
          password: 'a-very-long-password',
          sections: [],
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('rejects a phone owned by an existing non-admin without promoting them', async () => {
      prisma.user.findUnique.mockResolvedValueOnce(null);
      prisma.user.findFirst.mockResolvedValueOnce({ id: 'captain1', role: 'CAPTAIN' });

      await expect(
        service.create('a1', {
          name: 'New Admin',
          email: 'fresh@example.com',
          phone: ' 01012345678 ',
          password: 'a-very-long-password',
          sections: [],
        }),
      ).rejects.toMatchObject({ response: { code: 'ADMIN_PHONE_TAKEN' } });
      expect(prisma.user.findFirst).toHaveBeenCalledWith({
        where: { phone: '01012345678' },
        select: { id: true, role: true },
      });
      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('allows a phone already held by another admin and stores the trimmed value', async () => {
      prisma.user.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(viewRow());
      prisma.user.findFirst.mockResolvedValueOnce({ id: 'owner', role: 'ADMIN' });
      prisma.user.create.mockResolvedValue({ id: 'u2' });

      await service.create('a1', {
        name: 'New Admin',
        email: 'fresh@example.com',
        phone: ' 01012345678 ',
        password: 'a-very-long-password',
        sections: [],
      });

      expect(prisma.user.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          email: 'fresh@example.com',
          phone: '01012345678',
        }),
        select: { id: true },
      });
    });

    it('hashes with bcrypt cost 12, creates a wallet and never returns the hash', async () => {
      prisma.user.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(viewRow());
      prisma.user.create.mockResolvedValue({ id: 'u2' });

      const result = await service.create('a1', {
        name: '  New Admin  ',
        email: 'Second@Example.com',
        password: 'a-very-long-password',
        sections: [
          { section: AdminSection.SUPPORT, level: AdminAccessLevel.VIEW },
          { section: AdminSection.SUPPORT, level: AdminAccessLevel.EDIT },
          { section: AdminSection.FINANCE, level: AdminAccessLevel.VIEW },
        ],
      });

      expect(bcrypt.hash).toHaveBeenCalledWith('a-very-long-password', 12);
      expect(prisma.user.findUnique).toHaveBeenNthCalledWith(1, {
        where: { email: 'second@example.com' },
        select: { id: true, role: true },
      });
      expect(prisma.user.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          name: 'New Admin',
          email: 'second@example.com',
          passwordHash: '$2b$12$mocked-hash',
          role: 'ADMIN',
          wallet: { create: { balance: 0, currency: 'EGP' } },
        }),
        select: { id: true },
      });
      expect(prisma.adminProfile.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: 'u2',
          isOwner: false,
          createdByAdminId: 'a1',
          sections: {
            create: [
              { section: AdminSection.SUPPORT, level: AdminAccessLevel.EDIT },
              { section: AdminSection.FINANCE, level: AdminAccessLevel.VIEW },
            ],
          },
        }),
      });
      expect(JSON.stringify(result)).not.toContain('password');
      expect(result.implicitOwner).toBe(false);
    });
  });

  describe('update guardrails', () => {
    const selfTarget = {
      id: 'a1',
      role: 'ADMIN',
      adminProfile: { id: 'p1', isOwner: true, disabledAt: null },
    };

    beforeEach(() => {
      prisma.user.findUnique.mockResolvedValue(selfTarget);
    });

    it('stops an owner from editing their own sections', async () => {
      await expect(
        service.update('a1', 'a1', {
          sections: [{ section: AdminSection.FINANCE, level: AdminAccessLevel.EDIT }],
        }),
      ).rejects.toMatchObject({ response: { code: 'ADMIN_SELF_PERMISSIONS' } });
    });

    it('stops an owner from disabling themselves', async () => {
      await expect(service.update('a1', 'a1', { disabled: true })).rejects.toMatchObject({
        response: { code: 'ADMIN_SELF_DISABLE' },
      });
    });

    it('stops an owner from removing their own ownership', async () => {
      await expect(service.update('a1', 'a1', { isOwner: false })).rejects.toMatchObject({
        response: { code: 'ADMIN_SELF_DEMOTE' },
      });
    });

    it('returns 404 for a non-admin user id', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'c1', role: 'CLIENT', adminProfile: null });

      await expect(service.update('a1', 'c1', { disabled: true })).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('refuses to demote the last owner, counting implicit owners too', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'u2',
        role: 'ADMIN',
        adminProfile: { id: 'p2', isOwner: true, disabledAt: null },
      });
      prisma.user.count.mockResolvedValue(1);

      await expect(service.update('a1', 'u2', { isOwner: false })).rejects.toBeInstanceOf(
        ConflictException,
      );
      const where = prisma.user.count.mock.calls[0][0].where;
      expect(where.OR).toEqual(
        expect.arrayContaining([
          { adminProfile: { is: null } },
          { adminProfile: { is: { isOwner: true, disabledAt: null } } },
        ]),
      );
      expect(prisma.adminProfile.update).not.toHaveBeenCalled();
    });

    it('refuses to disable the last owner', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 'u2',
        role: 'ADMIN',
        adminProfile: { id: 'p2', isOwner: true, disabledAt: null },
      });
      prisma.user.count.mockResolvedValue(1);

      await expect(service.update('a1', 'u2', { disabled: true })).rejects.toMatchObject({
        response: { code: 'LAST_OWNER' },
      });
    });

    it('suspends the underlying user when disabling an admin', async () => {
      prisma.user.findUnique
        .mockResolvedValueOnce({
          id: 'u2',
          role: 'ADMIN',
          adminProfile: { id: 'p2', isOwner: false, disabledAt: null },
        })
        .mockResolvedValueOnce(viewRow());
      prisma.user.update.mockResolvedValue({ id: 'u2' });

      await service.update('a1', 'u2', { disabled: true });

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'u2' },
        data: { suspendedAt: expect.any(Date) },
      });
    });

    it('clears the suspension when re-enabling an admin', async () => {
      prisma.user.findUnique
        .mockResolvedValueOnce({
          id: 'u2',
          role: 'ADMIN',
          adminProfile: { id: 'p2', isOwner: false, disabledAt: new Date() },
        })
        .mockResolvedValueOnce(viewRow());
      prisma.user.update.mockResolvedValue({ id: 'u2' });

      await service.update('a1', 'u2', { disabled: false });

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'u2' },
        data: { suspendedAt: null },
      });
    });

    it('demotes another owner when more than one remains', async () => {
      prisma.user.findUnique
        .mockResolvedValueOnce({
          id: 'u2',
          role: 'ADMIN',
          adminProfile: { id: 'p2', isOwner: true, disabledAt: null },
        })
        .mockResolvedValueOnce(viewRow());
      prisma.user.count.mockResolvedValue(2);

      await service.update('a1', 'u2', { isOwner: false });

      expect(prisma.adminProfile.update).toHaveBeenCalledWith({
        where: { id: 'p2' },
        data: { isOwner: false, disabledAt: null },
      });
    });

    it('creates a profile when demoting an implicit owner', async () => {
      prisma.user.findUnique
        .mockResolvedValueOnce({ id: 'u2', role: 'ADMIN', adminProfile: null })
        .mockResolvedValueOnce(viewRow());
      prisma.user.count.mockResolvedValue(2);

      await service.update('a1', 'u2', { isOwner: false });

      expect(prisma.adminProfile.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: 'u2',
          isOwner: false,
          createdByAdminId: 'a1',
        }),
        select: { id: true },
      });
    });

    it('replaces section grants atomically', async () => {
      prisma.user.findUnique
        .mockResolvedValueOnce({
          id: 'u2',
          role: 'ADMIN',
          adminProfile: { id: 'p2', isOwner: false, disabledAt: null },
        })
        .mockResolvedValueOnce(viewRow());
      prisma.user.count.mockResolvedValue(2);

      await service.update('a1', 'u2', {
        sections: [{ section: AdminSection.CAPTAINS, level: AdminAccessLevel.EDIT }],
      });

      expect(prisma.adminSectionAccess.deleteMany).toHaveBeenCalledWith({
        where: { adminProfileId: 'p2' },
      });
      expect(prisma.adminSectionAccess.createMany).toHaveBeenCalledWith({
        data: [
          { adminProfileId: 'p2', section: AdminSection.CAPTAINS, level: AdminAccessLevel.EDIT },
        ],
      });
    });
  });

  describe('resetPassword', () => {
    it('404s for a missing admin', async () => {
      prisma.user.findFirst.mockResolvedValue(null);

      await expect(service.resetPassword('u2', 'a-very-long-password')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('hashes with cost 12 and returns no plaintext or hash', async () => {
      prisma.user.findFirst.mockResolvedValue({ id: 'u2' });
      prisma.user.update.mockResolvedValue({});

      const result = await service.resetPassword('u2', 'a-very-long-password');

      expect(bcrypt.hash).toHaveBeenCalledWith('a-very-long-password', 12);
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'u2' },
        data: { passwordHash: '$2b$12$mocked-hash' },
      });
      expect(result).toEqual({ userId: 'u2', reset: true });
      expect(JSON.stringify(result)).not.toContain('mocked-hash');
    });
  });

  describe('auditLog', () => {
    it('clamps the limit, applies filters and paginates with a cursor', async () => {
      const items = [
        { id: 'log3', createdAt: new Date('2026-12-03') },
        { id: 'log2', createdAt: new Date('2026-12-02') },
        { id: 'log1', createdAt: new Date('2026-12-01') },
      ];
      prisma.adminAuditLog.findMany.mockResolvedValue(items);

      const page = await service.auditLog({
        adminId: 'a1',
        outcome: AdminAuditOutcome.DENIED,
        from: '2026-12-01T00:00:00.000Z',
        to: '2026-12-31T23:59:59.000Z',
        limit: 2,
        cursor: 'log9',
      });

      expect(prisma.adminAuditLog.findMany).toHaveBeenCalledWith({
        where: {
          adminId: 'a1',
          outcome: AdminAuditOutcome.DENIED,
          createdAt: {
            gte: new Date('2026-12-01T00:00:00.000Z'),
            lte: new Date('2026-12-31T23:59:59.000Z'),
          },
        },
        take: 3,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        cursor: { id: 'log9' },
        skip: 1,
      });
      expect(page.items.map((row) => row.id)).toEqual(['log3', 'log2']);
      expect(page.nextCursor).toBe('log2');
    });

    it('caps an oversized limit at 200', async () => {
      prisma.adminAuditLog.findMany.mockResolvedValue([
        { id: 'log1', createdAt: new Date('2026-12-01') },
      ]);

      await service.auditLog({ limit: 500 });

      expect(prisma.adminAuditLog.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ take: 201 }),
      );
    });

    it('returns null nextCursor on the last page', async () => {
      prisma.adminAuditLog.findMany.mockResolvedValue([
        { id: 'log1', createdAt: new Date('2026-12-01') },
      ]);

      const page = await service.auditLog({ limit: 50 });

      expect(page.nextCursor).toBeNull();
    });
  });
});
