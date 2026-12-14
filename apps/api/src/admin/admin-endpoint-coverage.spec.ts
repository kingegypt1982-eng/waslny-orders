import { RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ADMIN_SECTION_MAP } from './admin-sections';
import {
  ADMIN_ANY_KEY,
  ADMIN_LEVEL_KEY,
  ADMIN_OWNER_ONLY_KEY,
  ADMIN_SECTION_KEY,
} from './admin-access.decorators';
import { AdminPermissionGuard } from './admin-permission.guard';
import { AdminController } from './admin.controller';
import { AdminTeamController } from './admin-team.controller';
import { AdminSupportController } from '../support/admin-support.controller';
import { AdminAppUpdateController } from '../app-update/admin-app-update.controller';
import { AdminReferralsController } from '../referrals/admin-referrals.controller';
import { AdminRoutingController } from '../routing/admin-routing.controller';
import { AdminSiteController } from '../site/admin-site.controller';
import { AdminSosController } from '../sos/admin-sos.controller';
import { AdminWelcomeOfferController } from '../welcome-offer/admin-welcome-offer.controller';

type AnyController = new (...args: never[]) => unknown;

const ADMIN_CONTROLLERS: AnyController[] = [
  AdminController,
  AdminTeamController,
  AdminSupportController,
  AdminAppUpdateController,
  AdminReferralsController,
  AdminRoutingController,
  AdminSiteController,
  AdminSosController,
  AdminWelcomeOfferController,
];

const METHOD_NAME: Record<number, string> = {
  [RequestMethod.GET]: 'GET',
  [RequestMethod.POST]: 'POST',
  [RequestMethod.PUT]: 'PUT',
  [RequestMethod.PATCH]: 'PATCH',
  [RequestMethod.DELETE]: 'DELETE',
  [RequestMethod.OPTIONS]: 'OPTIONS',
  [RequestMethod.HEAD]: 'HEAD',
};

interface DiscoveredRoute {
  key: string;
  controller: AnyController;
  handler: (...args: never[]) => unknown;
  httpMethod: string;
  path: string;
}

function controllerPrefix(controller: AnyController): string {
  const raw = Reflect.getMetadata(PATH_METADATA, controller);
  return Array.isArray(raw) ? raw[0] : raw ?? '';
}

function discover(): DiscoveredRoute[] {
  const routes: DiscoveredRoute[] = [];
  for (const controller of ADMIN_CONTROLLERS) {
    const proto = controller.prototype as Record<string, unknown>;
    const prefix = controllerPrefix(controller);
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === 'constructor') continue;
      const handler = proto[name];
      if (typeof handler !== 'function') continue;
      const routePath = Reflect.getMetadata(PATH_METADATA, handler);
      if (routePath === undefined) continue;
      const requestMethod = Reflect.getMetadata(METHOD_METADATA, handler) as number;
      const path = [prefix, routePath]
        .filter((part) => typeof part === 'string' && part.length > 0)
        .join('/');
      routes.push({
        key: `${controller.name}.${name}`,
        controller,
        handler: handler as (...args: never[]) => unknown,
        httpMethod: METHOD_NAME[requestMethod] ?? String(requestMethod),
        path: `/api/v1/${path}`.replace(/\/+/g, '/'),
      });
    }
  }
  return routes;
}

describe('Admin endpoint permission coverage', () => {
  const routes = discover();

  it('discovers every admin route (69 original + 6 team endpoints)', () => {
    expect(routes).toHaveLength(75);
  });

  it('applies AdminPermissionGuard to every admin controller after the auth guards', () => {
    for (const controller of ADMIN_CONTROLLERS) {
      const guards =
        (Reflect.getMetadata(GUARDS_METADATA, controller) as unknown[]) ?? [];
      expect(guards).toEqual(
        expect.arrayContaining([expect.any(Function), expect.any(Function)]),
      );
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

  it('has exactly one access rule for every route and no stale rules', () => {
    const discoveredKeys = routes.map((route) => route.key).sort();
    const mappedKeys = Object.keys(ADMIN_SECTION_MAP).sort();
    expect(discoveredKeys).toEqual(mappedKeys);
  });

  it('fails on any endpoint without a section, owner-only or any-admin marker', () => {
    for (const route of routes) {
      const section = Reflect.getMetadata(ADMIN_SECTION_KEY, route.handler);
      const ownerOnly = Reflect.getMetadata(ADMIN_OWNER_ONLY_KEY, route.handler);
      const anyAdmin = Reflect.getMetadata(ADMIN_ANY_KEY, route.handler);
      const markers = [section !== undefined, ownerOnly === true, anyAdmin === true]
        .filter(Boolean).length;
      expect({ key: route.key, markers }).toEqual({ key: route.key, markers: 1 });
    }
  });

  it('matches every decorator to the editable section map', () => {
    for (const route of routes) {
      const rule = ADMIN_SECTION_MAP[route.key];
      const section = Reflect.getMetadata(ADMIN_SECTION_KEY, route.handler);
      const ownerOnly = Reflect.getMetadata(ADMIN_OWNER_ONLY_KEY, route.handler);
      const anyAdmin = Reflect.getMetadata(ADMIN_ANY_KEY, route.handler);
      const level = Reflect.getMetadata(ADMIN_LEVEL_KEY, route.handler);

      if (rule.kind === 'section') {
        expect({ key: route.key, section }).toEqual({
          key: route.key,
          section: rule.section,
        });
        expect(level ?? null).toEqual(rule.level ?? null);
        expect(ownerOnly).toBeUndefined();
        expect(anyAdmin).toBeUndefined();
      } else if (rule.kind === 'owner') {
        expect(ownerOnly).toBe(true);
        expect(section).toBeUndefined();
        expect(anyAdmin).toBeUndefined();
      } else {
        expect(anyAdmin).toBe(true);
        expect(section).toBeUndefined();
        expect(ownerOnly).toBeUndefined();
      }
    }
  });
});
