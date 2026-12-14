import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AdminAccessService } from './admin-access.service';
import { AdminAuditInterceptor } from './admin-audit.interceptor';
import { AdminAuditService } from './admin-audit.service';
import { AdminPermissionGuard } from './admin-permission.guard';

/**
 * Global so every feature module that declares an admin controller can use
 * AdminPermissionGuard without re-importing it, and the audit interceptor is
 * registered exactly once.
 */
@Global()
@Module({
  providers: [
    AdminAuditService,
    AdminAccessService,
    AdminPermissionGuard,
    { provide: APP_INTERCEPTOR, useClass: AdminAuditInterceptor },
  ],
  exports: [AdminAuditService, AdminAccessService, AdminPermissionGuard],
})
export class AdminAccessModule {}
