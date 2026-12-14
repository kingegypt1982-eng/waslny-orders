import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AdminAccessLevel,
  AdminSection,
  Prisma,
  UserRole,
} from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { AdminAuditQueryDto } from './dto/admin-audit-query.dto';
import { AdminSectionGrantDto } from './dto/admin-section-grant.dto';
import { CreateAdminDto } from './dto/create-admin.dto';
import { UpdateAdminDto } from './dto/update-admin.dto';

const ADMIN_VIEW_SELECT = {
  id: true,
  name: true,
  email: true,
  suspendedAt: true,
  createdAt: true,
  adminProfile: {
    select: {
      isOwner: true,
      disabledAt: true,
      sections: {
        select: { section: true, level: true },
        orderBy: { section: 'asc' },
      },
    },
  },
} satisfies Prisma.UserSelect;

type AdminViewRow = Prisma.UserGetPayload<{ select: typeof ADMIN_VIEW_SELECT }>;

@Injectable()
export class AdminTeamService {
  constructor(private readonly prisma: PrismaService) {}

  async list() {
    const admins = await this.prisma.user.findMany({
      where: { role: UserRole.ADMIN },
      select: ADMIN_VIEW_SELECT,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

    const ids = admins.map((admin) => admin.id);
    const lastActivity = new Map<string, Date>();
    if (ids.length > 0) {
      const grouped = await this.prisma.adminAuditLog.groupBy({
        by: ['adminId'],
        where: { adminId: { in: ids } },
        _max: { createdAt: true },
      });
      for (const row of grouped) {
        if (row.adminId && row._max.createdAt) {
          lastActivity.set(row.adminId, row._max.createdAt);
        }
      }
    }

    return {
      items: admins.map((admin) =>
        this.toView(admin, lastActivity.get(admin.id) ?? null),
      ),
    };
  }

  async create(actorId: string, input: CreateAdminDto) {
    const email = input.email.trim().toLowerCase();
    const phone = input.phone?.trim();
    const existing = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, role: true },
    });
    if (existing) {
      throw new ConflictException({
        code: 'ADMIN_EMAIL_TAKEN',
        message: 'هذا البريد الإلكتروني مستخدم بالفعل.',
      });
    }

    if (phone) {
      const phoneOwner = await this.prisma.user.findFirst({
        where: { phone },
        select: { id: true, role: true },
      });
      // Never promote/re-use an existing non-admin account for an admin login.
      if (phoneOwner && phoneOwner.role !== UserRole.ADMIN) {
        throw new ConflictException({
          code: 'ADMIN_PHONE_TAKEN',
          message: 'رقم الهاتف مستخدم بالفعل لحساب غير إداري.',
        });
      }
    }

    const passwordHash = await bcrypt.hash(input.password, 12);
    const sections = this.normalizeSections(input.sections);

    const created = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          name: input.name.trim(),
          email,
          ...(phone ? { phone } : {}),
          passwordHash,
          role: UserRole.ADMIN,
          // Mirrors prisma/create-production-admin.ts: an admin gets a wallet.
          wallet: { create: { balance: 0, currency: 'EGP' } },
        },
        select: { id: true },
      });
      await tx.adminProfile.create({
        data: {
          userId: user.id,
          isOwner: false,
          createdByAdminId: actorId,
          ...(sections.length > 0
            ? {
                sections: {
                  create: sections.map((row) => ({
                    section: row.section,
                    level: row.level,
                  })),
                },
              }
            : {}),
        },
      });
      return user;
    });

    return this.getView(created.id);
  }

  async update(actorId: string, targetId: string, input: UpdateAdminDto) {
    const target = await this.prisma.user.findUnique({
      where: { id: targetId },
      select: {
        id: true,
        role: true,
        adminProfile: {
          select: { id: true, isOwner: true, disabledAt: true },
        },
      },
    });
    if (!target || target.role !== UserRole.ADMIN) {
      throw new NotFoundException('Admin not found');
    }

    const profile = target.adminProfile;
    const currentOwner = profile ? profile.isOwner : true;
    const currentDisabled = profile ? profile.disabledAt !== null : false;
    const nextOwner = input.isOwner ?? currentOwner;
    const nextDisabled = input.disabled ?? currentDisabled;

    if (targetId === actorId) {
      if (input.sections !== undefined) {
        throw new BadRequestException({
          code: 'ADMIN_SELF_PERMISSIONS',
          message: 'لا يمكنك تعديل صلاحياتك بنفسك.',
        });
      }
      if (input.disabled === true) {
        throw new BadRequestException({
          code: 'ADMIN_SELF_DISABLE',
          message: 'لا يمكنك تعطيل حسابك بنفسك.',
        });
      }
      if (input.isOwner === false) {
        throw new BadRequestException({
          code: 'ADMIN_SELF_DEMOTE',
          message: 'لا يمكنك إزالة ملكية حسابك بنفسك.',
        });
      }
    }

    const losingOwner =
      currentOwner && (!nextOwner || (nextDisabled && !currentDisabled));
    if (losingOwner) await this.assertNotLastOwner();

    const sections = input.sections
      ? this.normalizeSections(input.sections)
      : null;

    await this.prisma.$transaction(async (tx) => {
      let profileId = profile?.id;
      if (!profileId) {
        const created = await tx.adminProfile.create({
          data: {
            userId: targetId,
            isOwner: nextOwner,
            createdByAdminId: actorId,
            disabledAt: nextDisabled ? new Date() : null,
          },
          select: { id: true },
        });
        profileId = created.id;
      } else {
        await tx.adminProfile.update({
          where: { id: profileId },
          data: {
            isOwner: nextOwner,
            disabledAt: nextDisabled
              ? profile?.disabledAt ?? new Date()
              : null,
          },
        });
      }

      // A disabled admin must also fail JwtStrategy on every route, not only
      // the admin guard; re-enabling clears the suspension again.
      if (input.disabled !== undefined) {
        await tx.user.update({
          where: { id: targetId },
          data: { suspendedAt: nextDisabled ? new Date() : null },
        });
      }

      if (sections) {
        await tx.adminSectionAccess.deleteMany({
          where: { adminProfileId: profileId },
        });
        if (sections.length > 0) {
          await tx.adminSectionAccess.createMany({
            data: sections.map((row) => ({
              adminProfileId: profileId,
              section: row.section,
              level: row.level,
            })),
          });
        }
      }
    });

    return this.getView(targetId);
  }

  async resetPassword(targetId: string, password: string) {
    const target = await this.prisma.user.findFirst({
      where: { id: targetId, role: UserRole.ADMIN },
      select: { id: true },
    });
    if (!target) throw new NotFoundException('Admin not found');

    const passwordHash = await bcrypt.hash(password, 12);
    await this.prisma.user.update({
      where: { id: targetId },
      data: { passwordHash },
    });

    // The plaintext password is never returned or logged.
    return { userId: targetId, reset: true };
  }

  async auditLog(query: AdminAuditQueryDto) {
    const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 200);
    const where: Prisma.AdminAuditLogWhereInput = {};
    if (query.adminId) where.adminId = query.adminId;
    if (query.outcome) where.outcome = query.outcome;
    if (query.from || query.to) {
      where.createdAt = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: new Date(query.to) } : {}),
      };
    }

    const items = await this.prisma.adminAuditLog.findMany({
      where,
      take: limit + 1,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const hasMore = items.length > limit;
    const page = hasMore ? items.slice(0, limit) : items;

    return {
      items: page,
      nextCursor: hasMore ? page[page.length - 1]?.id ?? null : null,
    };
  }

  private async getView(userId: string) {
    const admin = await this.prisma.user.findUnique({
      where: { id: userId },
      select: ADMIN_VIEW_SELECT,
    });
    if (!admin) throw new NotFoundException('Admin not found');
    return this.toView(admin, null);
  }

  private toView(admin: AdminViewRow, lastActivityAt: Date | null) {
    const profile = admin.adminProfile;
    return {
      userId: admin.id,
      name: admin.name,
      email: admin.email,
      isOwner: profile ? profile.isOwner : true,
      implicitOwner: !profile,
      disabled: profile ? profile.disabledAt !== null : false,
      disabledAt: profile?.disabledAt ?? null,
      suspended: admin.suspendedAt !== null,
      sections: profile?.sections ?? [],
      lastActivityAt,
      createdAt: admin.createdAt,
    };
  }

  /**
   * Rejects removing/disabling the final active owner. Implicit owners (ADMIN
   * rows with no AdminProfile) count, so a deployment with only
   * create-production-admin.ts admins is protected too.
   */
  private async assertNotLastOwner() {
    const owners = await this.prisma.user.count({
      where: {
        role: UserRole.ADMIN,
        suspendedAt: null,
        OR: [
          { adminProfile: { is: null } },
          { adminProfile: { is: { isOwner: true, disabledAt: null } } },
        ],
      },
    });
    if (owners <= 1) {
      throw new ConflictException({
        code: 'LAST_OWNER',
        message: 'لا يمكن إلغاء أو تعطيل آخر مالك للنظام.',
      });
    }
  }

  private normalizeSections(sections: AdminSectionGrantDto[]) {
    const bySection = new Map<AdminSection, AdminAccessLevel>();
    for (const row of sections) bySection.set(row.section, row.level);
    return [...bySection.entries()].map(([section, level]) => ({
      section,
      level,
    }));
  }
}
