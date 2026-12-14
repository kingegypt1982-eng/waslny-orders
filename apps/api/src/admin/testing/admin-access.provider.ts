import { AdminAccessService } from '../admin-access.service';

/**
 * Test provider for specs that declare an admin controller directly. It makes
 * the caller an implicit owner (the same default as a legacy ADMIN account), so
 * existing endpoint tests keep exercising their real controller logic.
 */
export const adminAccessTestProvider = {
  provide: AdminAccessService,
  useValue: {
    resolve: async () => ({
      isOwner: true,
      implicitOwner: true,
      disabled: false,
      sections: [],
    }),
    auditDenied: async () => undefined,
  },
};
