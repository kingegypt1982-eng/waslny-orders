import { describe, expect, it } from 'vitest'
import {
  ADVANCE_REQUEST_FILTERS,
  advanceRequestStatusLabel,
  buildAdvanceRequestsPath,
  describeAdvanceActionError,
} from './advance-requests-view'

describe('advance-requests-view', () => {
  it('builds the list path with the status filter', () => {
    expect(buildAdvanceRequestsPath('')).toBe('/admin/advance-requests?take=200')
    expect(buildAdvanceRequestsPath('PENDING')).toBe('/admin/advance-requests?take=200&status=PENDING')
  })

  it('offers every request status as a filter and labels them', () => {
    expect(ADVANCE_REQUEST_FILTERS.map((filter) => filter.value)).toEqual(['', 'PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'])
    expect(advanceRequestStatusLabel('PENDING')).toBe('Pending')
    expect(advanceRequestStatusLabel('APPROVED')).toBe('Approved')
    expect(advanceRequestStatusLabel('SOMETHING_NEW')).toBe('SOMETHING_NEW')
  })

  it('explains a 409 (already reviewed) in Arabic', () => {
    const message = describeAdvanceActionError({ status: 409, message: 'Advance request is already approved' })
    expect(message).toContain('تمت مراجعة هذا الطلب بالفعل')
    expect(message).toContain('تحديث القائمة')
  })

  it('explains a 422 (limits changed) in Arabic and points at pricing', () => {
    const message = describeAdvanceActionError({ status: 422, message: 'Open advances total would exceed advanceMaxOpenTotal (400.00)' })
    expect(message).toContain('تغيرت حدود السلفة')
    expect(message).toContain('صفحة التسعير')
  })

  it('falls back to Arabic for unknown failures and keeps server text otherwise', () => {
    expect(describeAdvanceActionError(null)).toContain('تعذر تنفيذ العملية')
    expect(describeAdvanceActionError({ status: 0 })).toContain('تعذر الوصول إلى الخادم')
    expect(describeAdvanceActionError({ status: 500, message: 'boom' })).toBe('boom')
  })
})
