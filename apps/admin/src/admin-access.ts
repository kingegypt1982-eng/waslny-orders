/**
 * Single frontend source of truth for the section-based admin permissions.
 *
 * The backend (apps/api/src/admin/admin-sections.ts) owns the endpoint rules;
 * this file only knows which section each sidebar page needs. Keep both in sync
 * when a page moves between sections.
 */

export type AdminSectionName =
  | 'OPERATIONS'
  | 'CAPTAINS'
  | 'SUPPORT'
  | 'FINANCE'
  | 'GROWTH'

export type AdminLevelName = 'VIEW' | 'EDIT'

export type AdminSectionGrant = {
  section: AdminSectionName
  level: AdminLevelName
}

export type AdminAccess = {
  isOwner: boolean
  implicitOwner?: boolean
  sections: AdminSectionGrant[]
}

/** `ANY` is the dashboard / notification inbox; `OWNER` is owner-only. */
export type NavSection = AdminSectionName | 'ANY' | 'OWNER'

export const ADMIN_SECTIONS: AdminSectionName[] = [
  'OPERATIONS',
  'CAPTAINS',
  'SUPPORT',
  'FINANCE',
  'GROWTH',
]

export const ADMIN_SECTION_LABELS: Record<AdminSectionName, string> = {
  OPERATIONS: 'العمليات',
  CAPTAINS: 'الكباتن',
  SUPPORT: 'الدعم',
  FINANCE: 'المالية',
  GROWTH: 'النمو',
}

type NavItem = { to: string; section: NavSection }

/**
 * Page → section map. Mirrors the sidebar groups in the UI requirements:
 * Overview is available to every active admin; Pricing, Settings, Team and the
 * Audit log stay owner-only.
 */
export const ADMIN_NAV_ACCESS: NavItem[] = [
  { to: '/', section: 'ANY' },
  { to: '/orders', section: 'OPERATIONS' },
  { to: '/captains-map', section: 'OPERATIONS' },
  { to: '/sos', section: 'OPERATIONS' },
  { to: '/captains', section: 'CAPTAINS' },
  { to: '/site-leads', section: 'CAPTAINS' },
  { to: '/clients', section: 'SUPPORT' },
  { to: '/support', section: 'SUPPORT' },
  { to: '/wallets', section: 'FINANCE' },
  { to: '/topups', section: 'FINANCE' },
  { to: '/advance-requests', section: 'FINANCE' },
  { to: '/commission-refunds', section: 'FINANCE' },
  { to: '/reports', section: 'FINANCE' },
  { to: '/app-update', section: 'GROWTH' },
  { to: '/welcome-offer', section: 'GROWTH' },
  { to: '/referrals', section: 'GROWTH' },
  { to: '/site-settings', section: 'GROWTH' },
  { to: '/pricing', section: 'OWNER' },
  { to: '/settings', section: 'OWNER' },
  { to: '/team', section: 'OWNER' },
  { to: '/audit-log', section: 'OWNER' },
]

const NAV_BY_PATH = new Map(ADMIN_NAV_ACCESS.map((item) => [item.to, item.section]))

function normalizedPath(pathname: string) {
  const path = (pathname.split('?')[0] || '/').replace(/\/+$/, '')
  return path || '/'
}

/** Resolve a URL path (including `/captains/:userId`) to its section. */
export function sectionForPath(pathname: string): NavSection {
  const path = normalizedPath(pathname)
  const exact = NAV_BY_PATH.get(path)
  if (exact) return exact
  if (/^\/captains\/[^/]+$/.test(path)) return 'CAPTAINS'
  return 'ANY'
}

/** True when the admin may open the section. Owners bypass everything. */
export function canAccessSection(access: AdminAccess, section: NavSection): boolean {
  if (section === 'ANY') return true
  if (access.isOwner) return true
  if (section === 'OWNER') return false
  return access.sections.some((grant) => grant.section === section)
}

/** Level for a section: EDIT for owners and any-level pages, else the grant. */
export function levelForSection(
  access: AdminAccess,
  section: NavSection,
): AdminLevelName | null {
  if (section === 'ANY') return 'EDIT'
  if (section === 'OWNER') return access.isOwner ? 'EDIT' : null
  if (access.isOwner) return 'EDIT'
  return access.sections.find((grant) => grant.section === section)?.level ?? null
}

export function canEditSection(access: AdminAccess, section: AdminSectionName): boolean {
  return levelForSection(access, section) === 'EDIT'
}

/**
 * Arabic messages keyed by the API error code. The API already sends Arabic
 * for most of these, but the UI must never depend on server copy.
 */
export const ADMIN_ERROR_MESSAGES: Record<string, string> = {
  ADMIN_DISABLED: 'تم تعطيل حسابك. تواصل مع مالك النظام لإعادة تفعيله.',
  ADMIN_FORBIDDEN: 'ليست لديك صلاحية للوصول إلى هذا القسم.',
  ADMIN_SECTION_REQUIRED: 'ليست لديك صلاحية لتنفيذ هذا الإجراء.',
  ADMIN_TARGET_OWNER_ONLY: 'هذا الإجراء متاح لمالك النظام فقط.',
  ADMIN_EMAIL_TAKEN: 'هذا البريد الإلكتروني مستخدم بالفعل.',
  ADMIN_PHONE_TAKEN: 'رقم الهاتف مستخدم بالفعل لحساب غير إداري.',
  ADMIN_SELF_PERMISSIONS: 'لا يمكنك تعديل صلاحياتك بنفسك.',
  ADMIN_SELF_DISABLE: 'لا يمكنك تعطيل حسابك بنفسك.',
  ADMIN_SELF_DEMOTE: 'لا يمكنك إزالة ملكية حسابك بنفسك.',
  ADMIN_SELF_SUSPEND: 'لا يمكنك تعليق حسابك بنفسك.',
  LAST_OWNER: 'لا يمكن إلغاء أو تعطيل آخر مالك للنظام.',
  INVALID_ORDER: 'هذا الطلب غير موجود أو لا يخص المستخدم المحدد.',
  INVALID_TARGET_USER: 'يمكن إنشاء تذكرة دعم للعملاء أو المندوبين فقط.',
  USER_NOT_FOUND: 'المستخدم المطلوب غير موجود.',
  RATE_LIMITED: 'عدد المحاولات كبير. انتظر قليلاً ثم حاول مرة أخرى.',
  VALIDATION: 'راجع البيانات المدخلة وحاول مرة أخرى.',
  UNAUTHENTICATED: 'انتهت الجلسة. سجّل الدخول من جديد.',
}

export function adminErrorText(code?: string | null, status?: number): string {
  if (code && ADMIN_ERROR_MESSAGES[code]) return ADMIN_ERROR_MESSAGES[code]
  if (status === 429) return ADMIN_ERROR_MESSAGES.RATE_LIMITED
  if (status === 403) return ADMIN_ERROR_MESSAGES.ADMIN_FORBIDDEN
  if (status === 401) return ADMIN_ERROR_MESSAGES.UNAUTHENTICATED
  return 'تعذر تنفيذ الإجراء. حاول مرة أخرى.'
}
