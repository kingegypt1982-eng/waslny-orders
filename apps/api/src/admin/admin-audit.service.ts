import { Injectable, Logger } from '@nestjs/common';
import { AdminAuditOutcome, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface AuditableRequest {
  method?: string;
  originalUrl?: string;
  url?: string;
  route?: { path?: string };
  params?: Record<string, string | undefined>;
  body?: unknown;
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
  user?: { id?: string };
}

export interface AuditWriteInput {
  statusCode: number;
  outcome: AdminAuditOutcome;
}

const SENSITIVE_KEY = /password|token|secret|key|authorization/i;
const MAX_BODY_BYTES = 2048;
const MAX_DEPTH = 6;
const MAX_STRING = 500;
const MAX_UA = 300;
const MAX_IP = 64;

/**
 * Strips credentials from an arbitrary request body. Matches on key name, so
 * `newPassword`, `X-Api-Key`, `authorization` and `refreshToken` are all
 * removed regardless of casing.
 */
export function sanitizeAuditValue(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return '[TRUNCATED]';
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeAuditValue(item, depth + 1));
  }
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      result[key] = SENSITIVE_KEY.test(key)
        ? '[REDACTED]'
        : sanitizeAuditValue(item, depth + 1);
    }
    return result;
  }
  if (typeof value === 'string' && value.length > MAX_STRING) {
    return `${value.slice(0, MAX_STRING)}...`;
  }
  return value;
}

/** Returns a JSON-safe summary capped at 2KB, or undefined for empty bodies. */
export function summarizeAuditBody(body: unknown): Prisma.InputJsonValue | undefined {
  if (body === undefined || body === null) return undefined;
  if (typeof body !== 'object') return undefined;
  if (Array.isArray(body)) {
    if (body.length === 0) return undefined;
  } else if (Object.keys(body as Record<string, unknown>).length === 0) {
    return undefined;
  }

  const sanitized = sanitizeAuditValue(body);
  const json = JSON.stringify(sanitized);
  if (json.length <= MAX_BODY_BYTES) return sanitized as Prisma.InputJsonValue;
  return {
    truncated: true,
    bytes: json.length,
    preview: json.slice(0, MAX_BODY_BYTES),
  };
}

/** Route pattern (e.g. /admin/orders/:id) rather than the resolved URL. */
export function adminRoutePattern(req: AuditableRequest): string {
  const raw =
    req.route?.path ??
    (req.originalUrl ?? req.url ?? '').split('?')[0] ??
    '';
  const stripped = raw.replace(/^\/api\/v1/, '');
  return stripped || '/';
}

@Injectable()
export class AdminAuditService {
  private readonly logger = new Logger(AdminAuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Best-effort append. A failed insert is logged and swallowed: auditing must
   * never turn a successful admin action into an error.
   */
  async recordRequest(req: AuditableRequest, input: AuditWriteInput): Promise<void> {
    const method = (req.method ?? 'UNKNOWN').toUpperCase().slice(0, 10);
    const targetId = req.params?.userId ?? req.params?.id ?? null;
    const data = {
      adminId: req.user?.id ?? null,
      method,
      route: adminRoutePattern(req).slice(0, 300),
      targetId: targetId ? String(targetId).slice(0, 100) : null,
      statusCode: input.statusCode,
      outcome: input.outcome,
      bodySummary: method === 'GET' || method === 'HEAD'
        ? undefined
        : summarizeAuditBody(req.body),
      ip: req.ip ? req.ip.slice(0, MAX_IP) : null,
      userAgent: this.userAgent(req)?.slice(0, MAX_UA) ?? null,
    };

    try {
      await this.prisma.adminAuditLog.create({ data });
    } catch (error) {
      this.logger.warn(
        `Could not write admin audit log (${error instanceof Error ? error.name : 'UnknownError'})`,
      );
    }
  }

  private userAgent(req: AuditableRequest): string | undefined {
    const raw = req.headers?.['user-agent'];
    const value = Array.isArray(raw) ? raw[0] : raw;
    return typeof value === 'string' ? value : undefined;
  }
}
