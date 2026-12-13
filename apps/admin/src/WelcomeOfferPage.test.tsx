import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import WelcomeOfferPage from './WelcomeOfferPage'
import type { WelcomeOfferCandidate, WelcomeOfferOverview } from './welcome-offer-view'

const overview: WelcomeOfferOverview = {
  settings: {
    id: 'default',
    enabled: false,
    captainLimit: 50,
    bonusAmount: '100.00',
    promoCommissionPercent: '5.00',
    durationDays: 30,
    grantedCount: 37,
    activatedAt: null,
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

const candidates: WelcomeOfferCandidate[] = [
  {
    id: 'cap2',
    name: 'محمود',
    email: 'm@x.com',
    phone: '01000000000',
    createdAt: '2026-11-01T00:00:00Z',
    captain: { vehicleType: 'Motorcycle', vehiclePlate: 'ABC-123', approvedAt: '2026-11-02T00:00:00Z' },
  },
]

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <WelcomeOfferPage />
    </QueryClientProvider>,
  )
}

describe('WelcomeOfferPage', () => {
  let fetchMock: ReturnType<typeof vi.fn>
  let grantResult: Record<string, unknown>

  beforeEach(() => {
    localStorage.clear()
    grantResult = { granted: true, alreadyGranted: false, grant: null }
    fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/candidates')) return ok(candidates)
      if (init?.method === 'PATCH') return ok({ ...overview.settings, captainLimit: 60 })
      if (init?.method === 'POST') return ok(grantResult)
      return ok(overview)
    })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('renders counters, active windows and candidates', async () => {
    renderPage()

    expect(await screen.findByText('37 / 50')).toBeTruthy()
    expect(screen.getByText('3700.00 جنيه')).toBeTruthy()
    expect(screen.getByText('أحمد')).toBeTruthy()
    expect(screen.getByText('محمود')).toBeTruthy()
    expect(await screen.findByText('متوقف')).toBeTruthy()
  })

  it('saves the edited settings', async () => {
    renderPage()
    const limit = (await screen.findByLabelText('عدد الكباتن')) as HTMLInputElement
    await waitFor(() => expect(limit.value).toBe('50'))

    fireEvent.change(limit, { target: { value: '60' } })
    fireEvent.click(screen.getByRole('button', { name: /حفظ الإعدادات/ }))

    await waitFor(() => {
      const patch = fetchMock.mock.calls.find(
        (call) => (call[1] as RequestInit | undefined)?.method === 'PATCH',
      )
      expect(patch).toBeTruthy()
      expect(JSON.parse((patch![1] as RequestInit).body as string)).toMatchObject({
        captainLimit: 60,
        bonusAmount: 100,
        promoCommissionPercent: 5,
        durationDays: 30,
      })
    })
    expect(await screen.findByText('تم حفظ إعدادات العرض الترحيبي.')).toBeTruthy()
  })

  it('grants the offer to a chosen captain', async () => {
    renderPage()
    const button = await screen.findByRole('button', { name: /منح العرض/ })
    fireEvent.click(button)

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(
        (call) => (call[1] as RequestInit | undefined)?.method === 'POST',
      )
      expect(post?.[0]).toContain('/admin/welcome-offer/grants/cap2')
    })
    expect(await screen.findByText('تم منح البونص وبدء فترة العمولة الترويجية.')).toBeTruthy()
  })

  it('reports a captain who already received the offer', async () => {
    grantResult = { granted: false, alreadyGranted: true, grant: null }
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /منح العرض/ }))

    expect(await screen.findByText('هذا الكابتن حصل على البونص مسبقاً.')).toBeTruthy()
  })
})
