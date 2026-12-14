import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AdminAccessLevel, AdminSection } from '@prisma/client';
import {
  ADMIN_ANY_KEY,
  ADMIN_LEVEL_KEY,
  ADMIN_OWNER_ONLY_KEY,
  ADMIN_SECTION_KEY,
} from './admin-access.decorators';
import { AdminAccessService } from './admin-access.service';
import { AuditableRequest } from './admin-audit.service';

export const ADMIN_FORBIDDEN_MESSAGE = 'ليست لديك صلاحية للوصول إلى هذا القسم.';
export const ADMIN_DISABLED_MESSAGE =
  'تم تعطيل حساب المسؤول. يرجى التواصل مع مالك النظام.';

/**
 * Section-level authorization for every /admin endpoint.
 *
 * Runs after JwtAuthGuard and RolesGuard. Deny-by-default: an endpoint with no
 * @AdminSection, @OwnerOnly or @AdminAny metadata is rejected for every
 * non-owner admin. Owners always pass (after the disabled check). Permissions
 * are re-read on every request so disabling an admin takes effect immediately.
 */
@Injectable()
export class AdminPermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: AdminAccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuditableRequest & {
      adminAccess?: unknown;
      method: string;
    }>();
    const user = request.user;
    if (!user?.id || (user as { role?: string }).role !== 'ADMIN') {
      throw new ForbiddenException({
        code: 'ADMIN_FORBIDDEN',
        message: ADMIN_FORBIDDEN_MESSAGE,
      });
    }

    const snapshot = await this.access.resolve(user.id);
    request.adminAccess = snapshot;

    if (snapshot.disabled) {
      await this.access.auditDenied(request, 'ADMIN_DISABLED');
      throw new ForbiddenException({
        code: 'ADMIN_DISABLED',
        message: ADMIN_DISABLED_MESSAGE,
      });
    }

    if (snapshot.isOwner) return true;

    const handler = context.getHandler();
    const controller = context.getClass();
    const metadata = [handler, controller];

    if (this.reflector.getAllAndOverride<boolean>(ADMIN_OWNER_ONLY_KEY, metadata)) {
      return this.deny(request);
    }

    if (this.reflector.getAllAndOverride<boolean>(ADMIN_ANY_KEY, metadata)) {
      return true;
    }

    const section = this.reflector.getAllAndOverride<AdminSection>(
      ADMIN_SECTION_KEY,
      metadata,
    );
    // Fail closed: a route that forgot its decorator is owner-only by default.
    if (!section) return this.deny(request);

    const grant = snapshot.sections.find((row) => row.section === section);
    if (!grant) return this.deny(request);

    const override = this.reflector.getAllAndOverride<AdminAccessLevel>(
      ADMIN_LEVEL_KEY,
      metadata,
    );
    const level =
      override ??
      (['GET', 'HEAD'].includes(request.method?.toUpperCase()) ? 'VIEW' : 'EDIT');

    if (level === 'EDIT' && grant.level !== 'EDIT') return this.deny(request);

    return true;
  }

  private async deny(request: AuditableRequest): Promise<never> {
    await this.access.auditDenied(request, 'ADMIN_FORBIDDEN');
    throw new ForbiddenException({
      code: 'ADMIN_FORBIDDEN',
      message: ADMIN_FORBIDDEN_MESSAGE,
    });
  }
}
