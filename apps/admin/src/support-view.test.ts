import { describe, expect, it } from 'vitest'
import {
  buildSupportPath,
  supportCategoryLabel,
  supportRoleLabel,
  supportStatusLabel,
  supportTime,
} from './support-view'

describe('support view helpers', () => {
  it('builds the admin list path with status and search', () => {
    expect(buildSupportPath('ALL')).toBe('/admin/support/tickets?limit=100')
    expect(buildSupportPath('OPEN', ' wallet ')).toBe(
      '/admin/support/tickets?limit=100&status=OPEN&search=wallet',
    )
  })

  it('labels every status and category', () => {
    expect(supportStatusLabel('OPEN')).toBe('Open')
    expect(supportStatusLabel('ANSWERED')).toBe('Answered')
    expect(supportStatusLabel('CLOSED')).toBe('Closed')
    expect(supportCategoryLabel('ACCOUNT')).toBe('Account')
    expect(supportCategoryLabel('PAYMENT')).toBe('Payment')
    expect(supportCategoryLabel('TRIP')).toBe('Trip')
    expect(supportCategoryLabel('WALLET')).toBe('Wallet')
    expect(supportCategoryLabel('SUGGESTION')).toBe('Suggestion')
    expect(supportCategoryLabel('OTHER')).toBe('Other')
  })

  it('labels the ticket user roles shown in ticket lists', () => {
    expect(supportRoleLabel('CLIENT')).toBe('عميل')
    expect(supportRoleLabel('CAPTAIN')).toBe('كابتن')
    expect(supportRoleLabel('ADMIN')).toBe('إدارة')
    expect(supportRoleLabel(null)).toBe('—')
  })

  it('formats relative times', () => {
    const now = Date.parse('2026-01-02T12:00:00Z')
    expect(supportTime('2026-01-02T11:59:40Z', now)).toBe('just now')
    expect(supportTime('2026-01-02T11:30:00Z', now)).toBe('30m ago')
    expect(supportTime('2026-01-02T09:00:00Z', now)).toBe('3h ago')
    expect(supportTime('2025-12-31T12:00:00Z', now)).toBe('2d ago')
    expect(supportTime('not-a-date', now)).toBe('—')
  })
})
