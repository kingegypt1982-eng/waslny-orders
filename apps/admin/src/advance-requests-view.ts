/** Client-side model of GET /admin/advance-requests (Step 3 API). */
export type AdvanceRequestRow = {
  id: string
  captainId: string
  amount: number | string
  currency: string
  reason: string
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED'
  adminNote?: string | null
  advanceId?: string | null
  reviewedByAdminId?: string | null
  createdAt: string
  reviewedAt?: string | null
  captain?: {
    id: string
    name: string
    email: string
    phone?: string | null
    /** Current wallet balance, served by the list API itself. */
    walletBalance?: number | string
    /** Sum of the captain's OPEN advance debt, served by the list API itself. */
    openAdvanceTotal?: number | string
    /** DELIVERED + COMPLETED orders as captain, served by the list API. */
    completedTrips?: number
    /** SUCCEEDED wallet top-ups, served by the list API. */
    successfulTopUps?: number
  } | null
}

export const ADVANCE_REQUEST_FILTERS = [
  { value: '', label: 'All statuses' },
  { value: 'PENDING', label: 'Pending' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: 'CANCELLED', label: 'Cancelled' },
] as const

export function buildAdvanceRequestsPath(status: string): string {
  return `/admin/advance-requests?take=200${status ? `&status=${encodeURIComponent(status)}` : ''}`
}

export function advanceRequestStatusLabel(status: string): string {
  return ADVANCE_REQUEST_FILTERS.find((filter) => filter.value === status)?.label ?? status
}

/**
 * Arabic, actionable copy for approve/reject failures. 409 means another
 * admin already reviewed the request; 422 means the pricing limits changed
 * since the captain asked. Both refresh the list so the panel converges.
 */
export function describeAdvanceActionError(
  error: { status?: number; message?: string } | null | undefined,
): string {
  if (error?.status === 409) {
    return 'تمت مراجعة هذا الطلب بالفعل (وافق مسؤول آخر أو رفضه). سيتم تحديث القائمة.'
  }
  if (error?.status === 422) {
    return 'تغيرت حدود السلفة منذ تقديم الطلب: تجاوز حد السلفة الواحدة أو إجمالي السلف المفتوحة. راجع صفحة التسعير ثم حاول مجددًا.'
  }
  if (error?.status === 0) {
    return 'تعذر الوصول إلى الخادم. تحقق من الاتصال وحاول مجددًا.'
  }
  if (error?.message) return error.message
  return 'تعذر تنفيذ العملية. حاول مجددًا.'
}
