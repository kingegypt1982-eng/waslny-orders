import { ExecutionContext, SetMetadata, createParamDecorator } from '@nestjs/common';
import { AdminAccessLevel, AdminSection as PrismaAdminSection } from '@prisma/client';

export const ADMIN_SECTION_KEY = 'admin_section';
export const ADMIN_LEVEL_KEY = 'admin_level';
export const ADMIN_OWNER_ONLY_KEY = 'admin_owner_only';
export const ADMIN_ANY_KEY = 'admin_any';
export const ADMIN_AUDIT_READ_KEY = 'admin_audit_read';

/** String names of the Prisma enum, so call sites can write 'OPERATIONS'. */
export type AdminSectionName = keyof typeof PrismaAdminSection;
export type AdminLevelName = keyof typeof AdminAccessLevel;

/**
 * Binds an endpoint to one admin section. Without it (or @OwnerOnly/@AdminAny)
 * the permission guard fails closed for any non-owner admin.
 */
export const AdminSection = (section: AdminSectionName) =>
  SetMetadata(ADMIN_SECTION_KEY, section);

/**
 * Overrides the HTTP-method-derived level. GET/HEAD default to VIEW and every
 * other method to EDIT. Use VIEW only for a non-GET endpoint that is a pure
 * read (for example an export that has to POST a filter body).
 */
export const AdminLevel = (level: AdminLevelName) =>
  SetMetadata(ADMIN_LEVEL_KEY, level);

/** Only an owner may call this endpoint. */
export const OwnerOnly = () => SetMetadata(ADMIN_OWNER_ONLY_KEY, true);

/**
 * Any active admin may call this endpoint, regardless of sections. Reserved
 * for /admin/me, /admin/dashboard and the admin's own notification inbox.
 */
export const AdminAny = () => SetMetadata(ADMIN_ANY_KEY, true);

/**
 * Opts a GET/HEAD endpoint into the audit trail. GETs are otherwise not
 * logged; use this for reads of documents, invoices, chats and exports where
 * knowing who opened the data matters.
 */
export const AuditRead = () => SetMetadata(ADMIN_AUDIT_READ_KEY, true);

/** Snapshot loaded by AdminPermissionGuard for the current request. */
export interface AdminAccessSnapshot {
  isOwner: boolean;
  implicitOwner: boolean;
  disabled: boolean;
  sections: Array<{ section: PrismaAdminSection; level: AdminAccessLevel }>;
}

export const CurrentAdminAccess = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AdminAccessSnapshot =>
    context.switchToHttp().getRequest().adminAccess,
);
