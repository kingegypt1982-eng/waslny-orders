import type { AdminLevelName, AdminSectionName } from './admin-access.decorators';

/**
 * Single editable source of truth for admin endpoint permissions.
 *
 * The decorators on the controllers are what the guard reads at runtime; the
 * reflection test (admin-endpoint-coverage.spec.ts) asserts that every route
 * handler has a decorator and that the decorator matches this table. Add a new
 * endpoint here and to its controller in the same change.
 */
export type AdminEndpointRule =
  | { kind: 'section'; section: AdminSectionName; level?: AdminLevelName; auditRead?: boolean }
  | { kind: 'owner' }
  | { kind: 'any' };

export const ADMIN_SECTION_MAP: Record<string, AdminEndpointRule> = {
  // ── AdminController (39) ──────────────────────────────────────────────────
  'AdminController.dashboard': { kind: 'any' },
  'AdminController.orders': { kind: 'section', section: 'OPERATIONS' },
  'AdminController.orderEvents': { kind: 'section', section: 'OPERATIONS' },
  'AdminController.orderProofs': { kind: 'section', section: 'OPERATIONS' },
  'AdminController.orderInvoice': { kind: 'section', section: 'OPERATIONS' },
  'AdminController.orderInvoicePhoto': { kind: 'section', section: 'OPERATIONS', auditRead: true },
  'AdminController.orderChat': { kind: 'section', section: 'OPERATIONS', auditRead: true },
  'AdminController.acknowledgements': { kind: 'section', section: 'OPERATIONS' },
  'AdminController.updateOrder': { kind: 'section', section: 'OPERATIONS' },
  'AdminController.captains': { kind: 'section', section: 'CAPTAINS' },
  'AdminController.captainsMap': { kind: 'section', section: 'OPERATIONS' },
  'AdminController.captain': { kind: 'section', section: 'CAPTAINS' },
  'AdminController.captainDocument': { kind: 'section', section: 'CAPTAINS', auditRead: true },
  'AdminController.approve': { kind: 'section', section: 'CAPTAINS' },
  'AdminController.reject': { kind: 'section', section: 'CAPTAINS' },
  'AdminController.requestDocumentReupload': { kind: 'section', section: 'CAPTAINS' },
  'AdminController.acceptCaptainDocument': { kind: 'section', section: 'CAPTAINS' },
  'AdminController.suspendCaptain': { kind: 'section', section: 'CAPTAINS' },
  'AdminController.unsuspendCaptain': { kind: 'section', section: 'CAPTAINS' },
  'AdminController.notifications': { kind: 'any' },
  'AdminController.markNotificationRead': { kind: 'any' },
  'AdminController.markAllNotificationsRead': { kind: 'any' },
  'AdminController.clients': { kind: 'section', section: 'SUPPORT' },
  'AdminController.wallets': { kind: 'section', section: 'FINANCE' },
  'AdminController.transactions': { kind: 'section', section: 'FINANCE' },
  'AdminController.advances': { kind: 'section', section: 'FINANCE' },
  'AdminController.advanceRequests': { kind: 'section', section: 'FINANCE' },
  'AdminController.approveAdvanceRequest': { kind: 'section', section: 'FINANCE' },
  'AdminController.rejectAdvanceRequest': { kind: 'section', section: 'FINANCE' },
  'AdminController.createAdvance': { kind: 'section', section: 'FINANCE' },
  'AdminController.closeAdvance': { kind: 'section', section: 'FINANCE' },
  'AdminController.listTopUps': { kind: 'section', section: 'FINANCE' },
  'AdminController.reconcileTopUp': { kind: 'section', section: 'FINANCE' },
  // Target-dependent: the service resolves ADMIN/CAPTAIN/CLIENT permissions.
  'AdminController.suspendUser': { kind: 'any' },
  'AdminController.pricing': { kind: 'owner' },
  'AdminController.savePricing': { kind: 'owner' },
  'AdminController.commissionRefunds': { kind: 'section', section: 'FINANCE' },
  'AdminController.refundCommissionRefundNow': { kind: 'section', section: 'FINANCE' },
  'AdminController.cancelCommissionRefund': { kind: 'section', section: 'FINANCE' },

  // ── AdminSupportController (6) ────────────────────────────────────────────
  'AdminSupportController.create': { kind: 'section', section: 'SUPPORT' },
  'AdminSupportController.list': { kind: 'section', section: 'SUPPORT' },
  'AdminSupportController.get': { kind: 'section', section: 'SUPPORT' },
  'AdminSupportController.reply': { kind: 'section', section: 'SUPPORT' },
  'AdminSupportController.close': { kind: 'section', section: 'SUPPORT' },
  'AdminSupportController.reopen': { kind: 'section', section: 'SUPPORT' },

  // ── AdminAppUpdateController (5) ──────────────────────────────────────────
  'AdminAppUpdateController.overview': { kind: 'section', section: 'GROWTH' },
  'AdminAppUpdateController.audience': { kind: 'section', section: 'GROWTH' },
  'AdminAppUpdateController.downloads': { kind: 'section', section: 'GROWTH' },
  'AdminAppUpdateController.update': { kind: 'section', section: 'GROWTH' },
  'AdminAppUpdateController.broadcast': { kind: 'section', section: 'GROWTH' },

  // ── AdminReferralsController (2) ──────────────────────────────────────────
  'AdminReferralsController.overview': { kind: 'section', section: 'GROWTH' },
  'AdminReferralsController.updateSettings': { kind: 'owner' },

  // ── AdminRoutingController (1) ────────────────────────────────────────────
  // Provider diagnostics are not clearly owned by a business section.
  'AdminRoutingController.status': { kind: 'owner' },

  // ── AdminSiteController (6) ───────────────────────────────────────────────
  'AdminSiteController.getSettings': { kind: 'section', section: 'GROWTH' },
  'AdminSiteController.saveSettings': { kind: 'section', section: 'GROWTH' },
  'AdminSiteController.exportLeads': { kind: 'section', section: 'CAPTAINS', auditRead: true },
  'AdminSiteController.listLeads': { kind: 'section', section: 'CAPTAINS' },
  'AdminSiteController.updateLead': { kind: 'section', section: 'CAPTAINS' },
  'AdminSiteController.deleteLead': { kind: 'section', section: 'CAPTAINS' },

  // ── AdminSosController (7) ────────────────────────────────────────────────
  'AdminSosController.list': { kind: 'section', section: 'OPERATIONS' },
  'AdminSosController.count': { kind: 'section', section: 'OPERATIONS' },
  'AdminSosController.getSettings': { kind: 'section', section: 'OPERATIONS' },
  'AdminSosController.updateSettings': { kind: 'section', section: 'OPERATIONS' },
  'AdminSosController.acknowledge': { kind: 'section', section: 'OPERATIONS' },
  'AdminSosController.resolve': { kind: 'section', section: 'OPERATIONS' },
  'AdminSosController.falseAlarm': { kind: 'section', section: 'OPERATIONS' },

  // ── AdminWelcomeOfferController (4) ───────────────────────────────────────
  'AdminWelcomeOfferController.overview': { kind: 'section', section: 'GROWTH' },
  'AdminWelcomeOfferController.updateSettings': { kind: 'owner' },
  'AdminWelcomeOfferController.candidates': { kind: 'section', section: 'GROWTH' },
  'AdminWelcomeOfferController.grant': { kind: 'owner' },

  // ── AdminTeamController (6, owner-only except /me) ────────────────────────
  'AdminTeamController.me': { kind: 'any' },
  'AdminTeamController.list': { kind: 'owner' },
  'AdminTeamController.create': { kind: 'owner' },
  'AdminTeamController.update': { kind: 'owner' },
  'AdminTeamController.resetPassword': { kind: 'owner' },
  'AdminTeamController.auditLog': { kind: 'owner' },
};

/** AdminNotificationType → the section that owns it. */
export const ADMIN_NOTIFICATION_SECTION: Record<string, AdminSectionName> = {
  SUPPORT_TICKET: 'SUPPORT',
  ADVANCE_REQUESTED: 'FINANCE',
  SOS_ALERT: 'OPERATIONS',
  CAPTAIN_REGISTERED: 'CAPTAINS',
  CLIENT_REGISTERED: 'SUPPORT',
};
