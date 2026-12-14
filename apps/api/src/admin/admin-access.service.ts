import { Injectable } from '@nestjs/common';
import { AdminAccessLevel, AdminAuditOutcome, AdminSection } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AdminAccessSnapshot } from './admin-access.decorators';
import { AdminAuditService, AuditableRequest } from './admin-audit.service';

@Injectable()
export class AdminAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AdminAuditService,
  ) {}

  /**
   * One indexed lookup by the unique userId (plus its indexed section rows).
   * A missing profile is an implicit owner: existing ADMIN accounts keep full
   * access without any backfill.
   */
  async resolve(userId: string): Promise<AdminAccessSnapshot> {
    const profile = await this.prisma.adminProfile.findUnique({
      where: { userId },
      select: {
        isOwner: true,
        disabledAt: true,
        sections: { select: { section: true, level: true } },
      },
    });

    if (!profile) {
      return { isOwner: true, implicitOwner: true, disabled: false, sections: [] };
    }

    return {
      isOwner: profile.isOwner,
      implicitOwner: false,
      disabled: profile.disabledAt !== null,
      sections: profile.sections.map((row) => ({
        section: row.section as AdminSection,
        level: row.level as AdminAccessLevel,
      })),
    };
  }

  /** Best-effort audit of a permission denial (including GET requests). */
  async auditDenied(req: AuditableRequest, reason: string): Promise<void> {
    await this.audit.recordRequest(req, {
      statusCode: 403,
      outcome: AdminAuditOutcome.DENIED,
    });
    // `reason` is deliberately not persisted as free text; the route and admin
    // identify the request, and the guard's message tells the caller why.
    void reason;
  }
}
