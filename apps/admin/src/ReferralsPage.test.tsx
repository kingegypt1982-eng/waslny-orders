import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import ReferralsPage from './ReferralsPage'
import type { ReferralOverview } from './referral-view'

const overview: ReferralOverview = {
  settings: {
    id: 'default',
    enabled: false,
    rewardAmount: '50.00',
    referralsPerReward: 10,
    qualifyingTrips: 3,
    maxRewardsPerCaptain: 5,
    activatedAt: null,
    updatedAt: '2026-12-13T00:00:00Z',
  },
  stats: {
    total: 12,
    pending: 4,
    qualified: 6,
    voided: 2,
    paidRewards: 6,
    totalPaidAmount: 600,
    activeReferrers: 2,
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
    },
  ],
  topReferrers: [
    {
      referrerId: 'cap1',
      referrer: { id: 'cap1', name: 'أحمد', email: 'a@x.com' },
      rewardCount: 6,
      totalAmount: 600,
    },
  ],
}

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <ReferralsPage />
    </QueryClientProvider>,
  )
}

describe('ReferralsPage', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    localStorage.clear()
    fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') return ok({ ...overview.settings, enabled: true })
      return ok(overview)
    })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('renders the stats, rules and latest referrals', async () => {
    renderPage()

    expect(await screen.findByText('12')).toBeTruthy()
    expect(screen.getAllByText('600.00 جنيه').length).toBeGreaterThan(0)
    expect(screen.getAllByText('أحمد').length).toBeGreaterThan(0)
    expect(screen.getByText('محمود')).toBeTruthy()
    expect(screen.getByText('متوقف')).toBeTruthy()
    expect(screen.getByText(/سقف/)).toBeTruthy()
  })

  it('saves the edited settings, sending null for an empty cap', async () => {
    renderPage()
    const trips = (await screen.findByLabelText('عدد الرحلات المطلوب')) as HTMLInputElement
    await waitFor(() => expect(trips.value).toBe('3'))
    const perReward = screen.getByLabelText('عدد الإحالات لكل دفعة مكافأة') as HTMLInputElement
    const cap = screen.getByLabelText('سقف المكافآت لكل كابتن') as HTMLInputElement

    fireEvent.change(trips, { target: { value: '4' } })
    fireEvent.change(perReward, { target: { value: '12' } })
    fireEvent.change(cap, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: /حفظ الإعدادات/ }))

    await waitFor(() => {
      const patch = fetchMock.mock.calls.find(
        (call) => (call[1] as RequestInit | undefined)?.method === 'PATCH',
      )
      expect(patch).toBeTruthy()
      expect(JSON.parse((patch![1] as RequestInit).body as string)).toMatchObject({
        enabled: false,
        rewardAmount: 50,
        referralsPerReward: 12,
        qualifyingTrips: 4,
        maxRewardsPerCaptain: null,
      })
    })
    expect(await screen.findByText('تم حفظ إعدادات الإحالات.')).toBeTruthy()
  })
})
