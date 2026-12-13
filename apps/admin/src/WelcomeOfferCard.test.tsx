import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import WelcomeOfferCard from './WelcomeOfferCard'
import type { WelcomeOfferOverview } from './welcome-offer-view'

const overview: WelcomeOfferOverview = {
  settings: {
    id: 'default',
    enabled: true,
    captainLimit: 50,
    bonusAmount: '100.00',
    promoCommissionPercent: '5.00',
    durationDays: 30,
    grantedCount: 37,
    activatedAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-13T00:00:00Z',
  },
  stats: {
    grantedCount: 37,
    captainLimit: 50,
    remaining: 13,
    totalBonusAmount: 3700,
    activePromoCount: 12,
  },
  promoCaptains: [
    {
      id: 'g1',
      captainId: 'cap1',
      bonusAmount: '100.00',
      promoCommissionPercent: '5.00',
      grantedAt: '2026-12-01T00:00:00Z',
      promoEndsAt: '2026-12-31T00:00:00Z',
      grantedByAdminId: null,
      captain: { id: 'cap1', name: 'أحمد', email: 'a@x.com' },
    },
  ],
}

describe('WelcomeOfferCard', () => {
  afterEach(cleanup)

  it('shows grantees, total bonus and active promo captains', () => {
    render(<WelcomeOfferCard data={overview} />)

    const card = screen.getByText('العرض الترحيبي').closest('article')
    expect(card?.textContent).toContain('37 / 50')
    expect(card?.textContent).toContain('3700.00 جنيه')
    expect(card?.textContent).toContain('12')
    expect(card?.textContent).toContain('أحمد')
    expect(card?.textContent).toContain('العرض مفعّل')
  })

  it('renders an empty state and the disabled badge', () => {
    render(
      <WelcomeOfferCard
        data={{
          ...overview,
          settings: { ...overview.settings, enabled: false },
          stats: { ...overview.stats, grantedCount: 0, totalBonusAmount: 0, activePromoCount: 0 },
          promoCaptains: [],
        }}
      />,
    )

    expect(screen.getByText('العرض متوقف')).toBeTruthy()
    expect(screen.getByText('لا توجد فترات ترويجية نشطة حالياً.')).toBeTruthy()
  })

  it('surfaces a load failure and retries', () => {
    const retry = vi.fn()
    render(<WelcomeOfferCard error={{ message: 'network down' }} onRetry={retry} />)

    expect(screen.getByRole('alert').textContent).toContain('network down')
    screen.getByRole('button', { name: /إعادة المحاولة/ }).click()
    expect(retry).toHaveBeenCalledTimes(1)
  })
})
