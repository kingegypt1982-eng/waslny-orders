import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { AdminAuditOutcome } from '@prisma/client';
import { Observable, catchError, tap, throwError } from 'rxjs';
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
 * Audits every non-GET /admin request. Denials raised by the permission guard
 * are recorded by the guard itself, because Nest runs guards before
 * interceptors and a thrown 403 never reaches this observable.
 */
@Injectable()
export class AdminAuditInterceptor implements NestInterceptor {
  constructor(private readonly audit: AdminAuditService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<AuditableRequest>();
    const method = (request.method ?? '').toUpperCase();
    if (!isAdminRequestPath(request) || method === 'GET' || method === 'HEAD') {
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
