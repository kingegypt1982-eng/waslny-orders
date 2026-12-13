import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import ReferralsCard from './ReferralsCard'
import type { ReferralOverview } from './referral-view'

const overview: ReferralOverview = {
  settings: {
    id: 'default',
    enabled: true,
    rewardAmount: '100.00',
    qualifyingTrips: 3,
    maxRewardsPerCaptain: 5,
    activatedAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-13T00:00:00Z',
  },
  stats: {
    total: 12,
    pending: 4,
    qualified: 6,
    voided: 2,
    paidRewards: 6,
    totalPaidAmount: 600,
    activeReferrers: 3,
  },
  recent: [
    {
      id: 'r1',
      referralCode: 'WSLABCDEF',
      status: 'QUALIFIED',
      createdAt: '2026-12-10T00:00:00Z',
      qualifiedAt: '2026-12-12T00:00:00Z',
      referrer: { id: 'cap1', name: 'أحمد', email: 'a@x.com' },
      referredCaptain: { id: 'cap2', name: 'محمود', email: 'm@x.com' },
      reward: { id: 'w1', amount: '100.00', status: 'PAID', createdAt: '2026-12-12T00:00:00Z', paidAt: '2026-12-12T00:00:00Z' },
    },
  ],
  topReferrers: [],
}

describe('ReferralsCard', () => {
  afterEach(cleanup)

  it('shows totals, paid rewards and the referral rule', () => {
    render(<ReferralsCard data={overview} />)

    const card = screen.getByText('إحالة الكباتن').closest('article') as HTMLElement
    expect(card.textContent).toContain('12')
    expect(card.textContent).toContain('6')
    expect(card.textContent).toContain('600.00 جنيه')
    expect(card.textContent).toContain('النظام مفعّل')
    expect(card.textContent).toContain('سقف 5 مكافآت')
    expect(card.textContent).toContain('محمود')
  })

  it('surfaces a load error', () => {
    render(<ReferralsCard error={{ message: 'boom' }} />)
    expect(screen.getByRole('alert').textContent).toContain('boom')
  })
})
