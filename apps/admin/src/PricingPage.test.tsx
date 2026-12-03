import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PricingPage } from './Dashboard'

const settings = {
  id: 'default',
  basePrice: '30.00', pricePerKm: '8.00', commissionPercent: '10.00', minimumWalletBalance: '0.00',
  minTopUpAmount: '50.00', maxTopUpAmount: '10000.00', paymentFeePercent: '2.50', paymentFeeFixed: '0.00',
  manualCreditMaxAmount: '200.00', advanceMaxOpenTotal: '400.00', commissionRefundDelayHours: 24,
  advanceMinCompletedTrips: 35, advanceRequiresTopUp: false,
  captainReleaseRefundDelayed: false,
  minRadiusKm: '0.50', maxRadiusKm: '15.00', currency: 'EGP', disabledCategories: [], updatedAt: '2026-01-01',
}

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
const bad = (body: unknown, status = 400) => ({ ok: false, status, json: async () => body })

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}><PricingPage /></QueryClientProvider>)
}

describe('PricingPage save flow', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    localStorage.clear()
    fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (!init?.method) return ok(settings)
      return ok({ ...settings, basePrice: '35.50' })
    })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('sends DTO fields only, normalizes Arabic input, and reloads after success', async () => {
    renderPage()
    const basePrice = await waitFor(() => {
      const input = screen.getByLabelText('Base price (السعر الأساسي)') as HTMLInputElement
      expect(input.value).toBe('30.00')
      return input
    })

    fireEvent.change(basePrice, { target: { value: '٣٥٫٥' } })
    expect(basePrice.value).toBe('35.5')

    fireEvent.click(screen.getByRole('button', { name: /Save changes/ }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/admin/pricing'),
      expect.objectContaining({ method: 'PATCH' }),
    ))

    const patch = fetchMock.mock.calls.find((call) => (call[1] as RequestInit | undefined)?.method === 'PATCH')!
    const body = JSON.parse(patch[1].body as string) as Record<string, unknown>
    expect(Object.keys(body).sort()).toEqual([
      'advanceMaxOpenTotal', 'advanceMinCompletedTrips', 'advanceRequiresTopUp', 'basePrice',
      'captainReleaseRefundDelayed', 'commissionPercent', 'commissionRefundDelayHours',
      'manualCreditMaxAmount', 'maxTopUpAmount', 'minTopUpAmount', 'minimumWalletBalance',
      'paymentFeeFixed', 'paymentFeePercent', 'pricePerKm',
    ])
    expect(body.basePrice).toBe(35.5)
    expect(body).not.toHaveProperty('id')
    expect(body).not.toHaveProperty('minRadiusKm')

    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('تم حفظ الإعدادات بنجاح'))
    await waitFor(() => expect(fetchMock.mock.calls.filter((call) => !(call[1] as RequestInit | undefined)?.method).length).toBeGreaterThanOrEqual(2))
  })

  it('shows a concise save error instead of leaking the raw validation array', async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (!init?.method) return ok(settings)
      return bad({ message: [
        'property id should not exist',
        'basePrice must be a number conforming to the specified constraints',
      ] })
    })
    renderPage()
    await waitFor(() => {
      expect((screen.getByLabelText('Base price (السعر الأساسي)') as HTMLInputElement).value).toBe('30.00')
    })

    fireEvent.click(screen.getByRole('button', { name: /Save changes/ }))
    const alerts = await screen.findAllByRole('alert')
    const banner = alerts.find((node) => node.textContent?.includes('تعذر حفظ الإعدادات'))
    expect(banner?.textContent).toContain('Record id (معرّف السجل): حقل غير مسموح في التحديث')
    expect(banner?.textContent).toContain('Base price (السعر الأساسي): يجب أن يكون رقمًا')
    expect(banner?.textContent).not.toContain('conforming to the specified constraints')
  })

  it('blocks an empty numeric field before any PATCH request', async () => {
    renderPage()
    await waitFor(() => {
      expect((screen.getByLabelText('Base price (السعر الأساسي)') as HTMLInputElement).value).toBe('30.00')
    })

    fireEvent.change(screen.getByLabelText('Base price (السعر الأساسي)'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: /Save changes/ }))

    await waitFor(() => expect(screen.getAllByRole('alert').length).toBeGreaterThan(0))
    expect(screen.getAllByRole('alert').some((node) => node.textContent?.includes('القيمة مطلوبة.'))).toBe(true)
    expect(fetchMock.mock.calls.some((call) => (call[1] as RequestInit | undefined)?.method === 'PATCH')).toBe(false)
  })

  it('describes manualCreditMaxAmount as the single-advance limit', async () => {
    renderPage()
    await waitFor(() => {
      expect((screen.getByLabelText('Base price (السعر الأساسي)') as HTMLInputElement).value).toBe('30.00')
    })

    expect(screen.getByText('Max per single advance')).toBeTruthy()
    expect(screen.getByLabelText('Max per single advance — manual credit limit (حد السلفة الواحدة)')).toBeTruthy()
    expect(screen.queryByText('Manual credit max per operation')).toBeNull()
  })

  it('exposes the advance eligibility rules with Arabic guidance', async () => {
    renderPage()
    await waitFor(() => {
      expect((screen.getByLabelText('Base price (السعر الأساسي)') as HTMLInputElement).value).toBe('30.00')
    })

    const trips = screen.getByLabelText('Minimum completed trips for advance eligibility (أقل عدد رحلات مكتملة لأهلية السلفة)') as HTMLInputElement
    expect(trips.value).toBe('35')
    const topUp = screen.getByRole('checkbox', { name: 'Require one successful top-up' }) as HTMLInputElement
    expect(topUp.checked).toBe(false)
    expect(screen.getByText('أهلية طلب السلفة')).toBeTruthy()
    expect(screen.getByText(/القيمة 0 تعني بلا حد/)).toBeTruthy()
  })
})
