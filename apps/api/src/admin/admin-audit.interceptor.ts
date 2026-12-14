import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AdminAuditOutcome } from '@prisma/client';
import { Observable, catchError, tap, throwError } from 'rxjs';
import { ADMIN_AUDIT_READ_KEY } from './admin-access.decorators';
import { AdminAuditService, AuditableRequest } from './admin-audit.service';

/** True for the admin workspace only (global prefix included). */
export function isAdminRequestPath(req: AuditableRequest): boolean {
  const path = (req.originalUrl ?? req.url ?? '').split('?')[0] ?? '';
  return /^\/api\/v1\/admin(\/|$)/.test(path) || /^\/admin(\/|$)/.test(path);
}

function statusOf(error: unknown): number {
  if (error instanceof HttpException) return error.getStatus();
  return 500;
}

/**
 * Audits every non-GET /admin request. Read-only GETs stay out of the audit
 * trail unless the handler opts in with @AuditRead(). Denials raised by the
 * permission guard are recorded by the guard itself, because Nest runs guards
 * before interceptors and a thrown 403 never reaches this observable.
 */
@Injectable()
export class AdminAuditInterceptor implements NestInterceptor {
  constructor(
    private readonly audit: AdminAuditService,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<AuditableRequest>();
    const method = (request.method ?? '').toUpperCase();
    const isRead = method === 'GET' || method === 'HEAD';
    const auditRead =
      isRead &&
      this.reflector.getAllAndOverride<boolean>(ADMIN_AUDIT_READ_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) === true;

    if (!isAdminRequestPath(request) || (isRead && !auditRead)) {
      return next.handle();
    }

    const response = context.switchToHttp().getResponse<{ statusCode?: number }>();

    return next.handle().pipe(
      tap(() => {
        const statusCode = response.statusCode ?? 200;
        void this.audit.recordRequest(request, {
          statusCode,
          outcome: statusCode < 400
            ? AdminAuditOutcome.SUCCESS
            : statusCode === 403
              ? AdminAuditOutcome.DENIED
              : AdminAuditOutcome.FAILED,
        });
      }),
      catchError((error: unknown) => {
        // Only successful opted-in reads are audited; a failed read adds noise.
        if (isRead) return throwError(() => error);

        const statusCode = statusOf(error);
        void this.audit.recordRequest(request, {
          statusCode,
          outcome: statusCode === 403
            ? AdminAuditOutcome.DENIED
            : AdminAuditOutcome.FAILED,
        });
        return throwError(() => error);
      }),
    );
  }
}
