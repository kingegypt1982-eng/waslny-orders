import { describe, expect, it } from 'vitest'
import {
  ADMIN_ERROR_MESSAGES,
  adminErrorText,
  canAccessSection,
  canEditSection,
  levelForSection,
  sectionForPath,
  type AdminAccess,
} from './admin-access'

const scoped: AdminAccess = {
  isOwner: false,
  sections: [
    { section: 'OPERATIONS', level: 'VIEW' },
    { section: 'FINANCE', level: 'EDIT' },
  ],
}

describe('admin section access model', () => {
  it('maps dashboard paths (including captain details) to their section', () => {
    expect(sectionForPath('/')).toBe('ANY')
    expect(sectionForPath('/orders?status=PENDING')).toBe('OPERATIONS')
    expect(sectionForPath('/captains-map/')).toBe('OPERATIONS')
    expect(sectionForPath('/captains/user-1')).toBe('CAPTAINS')
    expect(sectionForPath('/team')).toBe('OWNER')
    expect(sectionForPath('/unknown')).toBe('ANY')
  })

  it('keeps overview open to everyone and owner-only pages closed to scoped admins', () => {
    expect(canAccessSection(scoped, 'ANY')).toBe(true)
    expect(canAccessSection(scoped, 'OPERATIONS')).toBe(true)
    expect(canAccessSection(scoped, 'CAPTAINS')).toBe(false)
    expect(canAccessSection(scoped, 'OWNER')).toBe(false)
    expect(canAccessSection({ isOwner: true, sections: [] }, 'OWNER')).toBe(true)
  })

  it('distinguishes view and edit grants', () => {
    expect(levelForSection(scoped, 'OPERATIONS')).toBe('VIEW')
    expect(levelForSection(scoped, 'FINANCE')).toBe('EDIT')
    expect(levelForSection(scoped, 'SUPPORT')).toBeNull()
    expect(canEditSection(scoped, 'OPERATIONS')).toBe(false)
    expect(canEditSection(scoped, 'FINANCE')).toBe(true)
    expect(canEditSection({ isOwner: true, sections: [] }, 'CAPTAINS')).toBe(true)
  })

  it('falls back to Arabic copy when the API only sends a code or status', () => {
    expect(adminErrorText('ADMIN_SELF_DISABLE')).toContain('تعطيل حسابك')
    expect(adminErrorText('SOMETHING_ELSE', 403)).toContain('ليست لديك صلاحية')
    expect(adminErrorText(undefined, 401)).toContain('انتهت الجلسة')
    expect(adminErrorText()).toContain('تعذر تنفيذ الإجراء')
  })

  it('maps support-ticket creation errors and rate limits to Arabic copy', () => {
    expect(adminErrorText('INVALID_ORDER')).toBe(ADMIN_ERROR_MESSAGES.INVALID_ORDER)
    expect(adminErrorText('INVALID_TARGET_USER')).toContain('للعملاء')
    expect(adminErrorText('USER_NOT_FOUND')).toContain('المستخدم')
    expect(adminErrorText(undefined, 429)).toBe(ADMIN_ERROR_MESSAGES.RATE_LIMITED)
    expect(adminErrorText('THROTTLED', 429)).toBe(ADMIN_ERROR_MESSAGES.RATE_LIMITED)
  })
})
