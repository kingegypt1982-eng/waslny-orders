import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  AdminAny,
  AdminLevel,
  AdminSection,
  OwnerOnly,
} from './admin-access.decorators';
import { AdminAccessService } from './admin-access.service';
import {
  ADMIN_DISABLED_MESSAGE,
  ADMIN_FORBIDDEN_MESSAGE,
  AdminPermissionGuard,
} from './admin-permission.guard';

class TestController {
  @AdminSection('OPERATIONS')
  viewOperations() {}

  @AdminSection('SUPPORT')
  viewSupport() {}

  @AdminSection('FINANCE')
  editFinance() {}

  @AdminSection('SUPPORT')
  @AdminLevel('VIEW')
  readOnlyPost() {}

  @OwnerOnly()
  ownerOnly() {}

  @AdminAny()
  anyAdmin() {}

  bare() {}
}

const OWNER = {
  isOwner: true,
  implicitOwner: false,
  disabled: false,
  sections: [],
};
const IMPLICIT_OWNER = {
  isOwner: true,
  implicitOwner: true,
  disabled: false,
  sections: [],
};
const SUPPORT_VIEW = {
  isOwner: false,
  implicitOwner: false,
  disabled: false,
  sections: [{ section: 'SUPPORT', level: 'VIEW' }],
};
const FINANCE_EDIT = {
  isOwner: false,
  implicitOwner: false,
  disabled: false,
  sections: [{ section: 'FINANCE', level: 'EDIT' }],
};
const DISABLED = {
  isOwner: true,
  implicitOwner: false,
  disabled: true,
  sections: [],
};

describe('AdminPermissionGuard', () => {
  let access: {
    resolve: jest.Mock;
    auditDenied: jest.Mock;
  };
  let guard: AdminPermissionGuard;

  const context = (
    handler: keyof TestController,
    method: string,
    user: { id?: string; role?: string } = { id: 'a1', role: 'ADMIN' },
  ) =>
    ({
      getHandler: () => TestController.prototype[handler],
      getClass: () => TestController,
      switchToHttp: () => ({
        getRequest: () => ({
          user,
          method,
          params: {},
          body: {},
          headers: {},
          route: { path: '/admin/test' },
        }),
      }),
    }) as unknown as ExecutionContext;

  beforeEach(() => {
    access = {
      resolve: jest.fn().mockResolvedValue(OWNER),
      auditDenied: jest.fn().mockResolvedValue(undefined),
    };
    guard = new AdminPermissionGuard(
      new Reflector(),
      access as unknown as AdminAccessService,
    );
  });

  it('lets an implicit owner (no AdminProfile) through any route', async () => {
    access.resolve.mockResolvedValue(IMPLICIT_OWNER);

    await expect(guard.canActivate(context('bare', 'POST'))).resolves.toBe(true);
    expect(access.resolve).toHaveBeenCalledWith('a1');
  });

  it('lets an explicit owner through even for an undecorated handler', async () => {
    await expect(guard.canActivate(context('bare', 'DELETE'))).resolves.toBe(true);
  });

  it('rejects a disabled owner with a clear Arabic message and audits it', async () => {
    access.resolve.mockResolvedValue(DISABLED);

    await expect(guard.canActivate(context('viewOperations', 'GET'))).rejects.toMatchObject({
      response: { code: 'ADMIN_DISABLED', message: ADMIN_DISABLED_MESSAGE },
    });
    expect(access.auditDenied).toHaveBeenCalledTimes(1);
  });

  it('rejects a non-ADMIN user before reading permissions', async () => {
    await expect(
      guard.canActivate(context('viewOperations', 'GET', { id: 'c1', role: 'CLIENT' })),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(access.resolve).not.toHaveBeenCalled();
  });

  it('allows a VIEW grant to GET a section route', async () => {
    access.resolve.mockResolvedValue(SUPPORT_VIEW);

    await expect(guard.canActivate(context('viewSupport', 'GET'))).resolves.toBe(true);
  });

  it('denies VIEW on a non-GET by default', async () => {
    access.resolve.mockResolvedValue(SUPPORT_VIEW);

    await expect(guard.canActivate(context('viewOperations', 'POST'))).rejects.toMatchObject({
      response: { code: 'ADMIN_FORBIDDEN', message: ADMIN_FORBIDDEN_MESSAGE },
    });
    expect(access.auditDenied).toHaveBeenCalledTimes(1);
  });

  it('allows EDIT on GET and on non-GET routes of that section', async () => {
    access.resolve.mockResolvedValue(FINANCE_EDIT);

    await expect(guard.canActivate(context('editFinance', 'GET'))).resolves.toBe(true);
    await expect(guard.canActivate(context('editFinance', 'POST'))).resolves.toBe(true);
  });

  it('denies a section the admin does not hold', async () => {
    access.resolve.mockResolvedValue(FINANCE_EDIT);

    await expect(guard.canActivate(context('viewOperations', 'GET'))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('honours @AdminLevel(VIEW) on a non-GET read endpoint', async () => {
    access.resolve.mockResolvedValue(SUPPORT_VIEW);

    await expect(guard.canActivate(context('readOnlyPost', 'POST'))).resolves.toBe(true);
  });

  it('fails closed for an undecorated handler when the admin is not an owner', async () => {
    access.resolve.mockResolvedValue(FINANCE_EDIT);

    await expect(guard.canActivate(context('bare', 'GET'))).rejects.toMatchObject({
      response: { code: 'ADMIN_FORBIDDEN' },
    });
    expect(access.auditDenied).toHaveBeenCalledTimes(1);
  });

  it('treats @OwnerOnly as denied for a non-owner with every section', async () => {
    access.resolve.mockResolvedValue({
      isOwner: false,
      implicitOwner: false,
      disabled: false,
      sections: [
        { section: 'OPERATIONS', level: 'EDIT' },
        { section: 'CAPTAINS', level: 'EDIT' },
        { section: 'SUPPORT', level: 'EDIT' },
        { section: 'FINANCE', level: 'EDIT' },
        { section: 'GROWTH', level: 'EDIT' },
      ],
    });

    await expect(guard.canActivate(context('ownerOnly', 'GET'))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('lets any active admin use @AdminAny routes', async () => {
    access.resolve.mockResolvedValue(SUPPORT_VIEW);

    await expect(guard.canActivate(context('anyAdmin', 'GET'))).resolves.toBe(true);
  });

  it('re-reads permissions on every request', async () => {
    access.resolve
      .mockResolvedValueOnce(SUPPORT_VIEW)
      .mockResolvedValueOnce(FINANCE_EDIT)
      .mockResolvedValueOnce(SUPPORT_VIEW);

    await expect(guard.canActivate(context('viewSupport', 'GET'))).resolves.toBe(true);
    await expect(guard.canActivate(context('viewSupport', 'GET'))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(guard.canActivate(context('viewSupport', 'GET'))).resolves.toBe(true);
    expect(access.resolve).toHaveBeenCalledTimes(3);
  });
});
