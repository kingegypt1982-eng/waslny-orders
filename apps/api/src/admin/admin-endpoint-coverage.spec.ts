import { RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import * as fs from 'fs';
import * as path from 'path';
import { ROLES_KEY } from '../auth/auth.decorators';
import {
  ADMIN_ANY_KEY,
  ADMIN_AUDIT_READ_KEY,
  ADMIN_LEVEL_KEY,
  ADMIN_OWNER_ONLY_KEY,
  ADMIN_SECTION_KEY,
} from './admin-access.decorators';
import { AdminPermissionGuard } from './admin-permission.guard';
import { ADMIN_SECTION_MAP } from './admin-sections';

type AnyController = new (...args: never[]) => unknown;
type AnyHandler = (...args: never[]) => unknown;

interface DiscoveredRoute {
  key: string;
  controller: AnyController;
  handler: AnyHandler;
  httpMethod: string;
  path: string;
  roles: string[];
}

const SRC_ROOT = path.resolve(__dirname, '..');

const METHOD_NAME: Record<number, string> = {
  [RequestMethod.GET]: 'GET',
  [RequestMethod.POST]: 'POST',
  [RequestMethod.PUT]: 'PUT',
  [RequestMethod.PATCH]: 'PATCH',
  [RequestMethod.DELETE]: 'DELETE',
  [RequestMethod.OPTIONS]: 'OPTIONS',
  [RequestMethod.HEAD]: 'HEAD',
};

function controllerFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return controllerFiles(full);
    return entry.name.endsWith('.controller.ts') && !entry.name.includes('.spec.')
      ? [full]
      : [];
  });
}

/** Loads every @Controller class in src/ so new controllers are covered too. */
function loadControllers(): AnyController[] {
  const found = new Map<AnyController, string>();
  for (const file of controllerFiles(SRC_ROOT)) {
    const moduleExports = require(file) as Record<string, unknown>;
    for (const value of Object.values(moduleExports)) {
      if (
        typeof value === 'function' &&
        Reflect.getMetadata(PATH_METADATA, value) !== undefined &&
        !found.has(value as AnyController)
      ) {
        found.set(value as AnyController, path.relative(SRC_ROOT, file));
      }
    }
  }
  return [...found.keys()];
}

function controllerPrefix(controller: AnyController): string {
  const raw = Reflect.getMetadata(PATH_METADATA, controller);
  return Array.isArray(raw) ? raw[0] : raw ?? '';
}

function effectiveRoles(controller: AnyController, handler: AnyHandler): string[] {
  const roles =
    (Reflect.getMetadata(ROLES_KEY, handler) as string[] | undefined) ??
    (Reflect.getMetadata(ROLES_KEY, controller) as string[] | undefined);
  return roles ?? [];
}

function discover(): DiscoveredRoute[] {
  const routes: DiscoveredRoute[] = [];
  for (const controller of loadControllers()) {
    const proto = controller.prototype as Record<string, unknown>;
    const prefix = controllerPrefix(controller);
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === 'constructor') continue;
      const handler = proto[name];
      if (typeof handler !== 'function') continue;
      const routePath = Reflect.getMetadata(PATH_METADATA, handler);
      if (routePath === undefined) continue;
      const requestMethod = Reflect.getMetadata(METHOD_METADATA, handler) as number;
      const joined = [prefix, routePath]
        .filter((part) => typeof part === 'string' && part.length > 0)
        .join('/');
      routes.push({
        key: `${controller.name}.${name}`,
        controller,
        handler: handler as AnyHandler,
        httpMethod: METHOD_NAME[requestMethod] ?? String(requestMethod),
        path: `/api/v1/${joined}`.replace(/\/+/g, '/'),
        roles: effectiveRoles(controller, handler as AnyHandler),
      });
    }
  }
  return routes;
}

describe('Admin endpoint permission coverage', () => {
  const routes = discover();
  const adminRoutes = routes.filter((route) => route.roles.includes('ADMIN'));

  it('discovers admin-role routes across the whole application (69 original + 6 team)', () => {
    expect(adminRoutes).toHaveLength(75);
  });

  it('applies AdminPermissionGuard to every controller that allows ADMIN', () => {
    const controllers = [...new Set(adminRoutes.map((route) => route.controller))];
    for (const controller of controllers) {
      const guards =
        (Reflect.getMetadata(GUARDS_METADATA, controller) as unknown[]) ?? [];
      expect(guards).toContain(AdminPermissionGuard);
      const names = guards.map((guard) => (guard as { name?: string }).name);
      expect(names.indexOf('JwtAuthGuard')).toBeLessThan(
        names.indexOf('AdminPermissionGuard'),
      );
      expect(names.indexOf('RolesGuard')).toBeLessThan(
        names.indexOf('AdminPermissionGuard'),
      );
    }
  });

  it('has exactly one access rule for every ADMIN route and no stale rules', () => {
    const discoveredKeys = adminRoutes.map((route) => route.key).sort();
    const mappedKeys = Object.keys(ADMIN_SECTION_MAP).sort();
    expect(discoveredKeys).toEqual(mappedKeys);
  });

  it('fails on any ADMIN route without a section, owner-only or any-admin marker', () => {
    for (const route of adminRoutes) {
      const section = Reflect.getMetadata(ADMIN_SECTION_KEY, route.handler);
      const ownerOnly = Reflect.getMetadata(ADMIN_OWNER_ONLY_KEY, route.handler);
      const anyAdmin = Reflect.getMetadata(ADMIN_ANY_KEY, route.handler);
      const markers = [section !== undefined, ownerOnly === true, anyAdmin === true]
        .filter(Boolean).length;
      expect({ key: route.key, markers }).toEqual({ key: route.key, markers: 1 });
    }
  });

  it('matches every decorator (section, level, owner, any, audit-read) to the map', () => {
    for (const route of adminRoutes) {
      const rule = ADMIN_SECTION_MAP[route.key];
      const section = Reflect.getMetadata(ADMIN_SECTION_KEY, route.handler);
      const ownerOnly = Reflect.getMetadata(ADMIN_OWNER_ONLY_KEY, route.handler);
      const anyAdmin = Reflect.getMetadata(ADMIN_ANY_KEY, route.handler);
      const level = Reflect.getMetadata(ADMIN_LEVEL_KEY, route.handler);
      const auditRead = Reflect.getMetadata(ADMIN_AUDIT_READ_KEY, route.handler);

      if (rule.kind === 'section') {
        expect({ key: route.key, section }).toEqual({
          key: route.key,
          section: rule.section,
        });
        expect(level ?? null).toEqual(rule.level ?? null);
        expect(auditRead === true).toBe(rule.auditRead === true);
        expect(ownerOnly).toBeUndefined();
        expect(anyAdmin).toBeUndefined();
      } else if (rule.kind === 'owner') {
        expect(ownerOnly).toBe(true);
        expect(section).toBeUndefined();
        expect(anyAdmin).toBeUndefined();
        expect(auditRead).toBeUndefined();
      } else {
        expect(anyAdmin).toBe(true);
        expect(section).toBeUndefined();
        expect(ownerOnly).toBeUndefined();
        expect(auditRead).toBeUndefined();
      }
    }
  });

  it('keeps admin access markers off routes that do not allow ADMIN', () => {
    const nonAdminRoutes = routes.filter((route) => !route.roles.includes('ADMIN'));
    for (const route of nonAdminRoutes) {
      expect(Reflect.getMetadata(ADMIN_SECTION_KEY, route.handler)).toBeUndefined();
      expect(Reflect.getMetadata(ADMIN_OWNER_ONLY_KEY, route.handler)).toBeUndefined();
      expect(Reflect.getMetadata(ADMIN_ANY_KEY, route.handler)).toBeUndefined();
    }
  });

  /**
   * Non-admin controllers that any authenticated user (including ADMIN) can
   * call. Every entry must be public or scoped to the caller; none returns
   * another user's data. A new controller that omits @Roles must be added here
   * with a justification, otherwise this test fails.
   */
  const SHARED_ROUTES_REACHABLE_BY_ADMIN: Record<string, string> = {
    AppController: 'public root and health probe',
    AppUpdateController: 'public app version metadata',
    PublicAppDownloadController: 'public APK download',
    AuthController: 'login/register are public; me/password routes are self-scoped',
    ProfileController: 'updates only the caller profile',
    FirebaseController: 'issues a Firebase token for the caller',
    NotificationsController: 'reads and writes only the caller inbox',
    PoliciesController: 'reads a public policy document',
    AcknowledgementsController: 'records only the caller acknowledgement',
    OrdersController:
      'participant-scoped reads: ADMIN no longer bypasses ownership; admin reads use /admin/orders/*',
    RoutingController: 'generic route preview and geocoding',
    PublicSiteController: 'public site content',
    PaymentReturnController: 'public payment return page',
    WebhooksController: 'provider webhooks verified by signature',
  };

  it('documents every non-admin route reachable by ADMIN and fails on new ones', () => {
    const reachable = routes.filter(
      (route) =>
        (route.roles.length === 0 || route.roles.includes('ADMIN')) &&
        Reflect.getMetadata(ADMIN_SECTION_KEY, route.handler) === undefined &&
        Reflect.getMetadata(ADMIN_OWNER_ONLY_KEY, route.handler) !== true &&
        Reflect.getMetadata(ADMIN_ANY_KEY, route.handler) !== true,
    );

    const undocumented = reachable
      .filter((route) => !(route.controller.name in SHARED_ROUTES_REACHABLE_BY_ADMIN))
      .map((route) => `${route.controller.name}.${route.key.split('.')[1]} ${route.httpMethod} ${route.path}`);

    expect(undocumented).toEqual([]);
  });
});
