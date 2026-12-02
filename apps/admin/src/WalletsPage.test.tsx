import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { WalletsPage } from './Dashboard'

const wallets = [{
  id: 'cap1', name: 'Captain One', email: 'cap@example.com',
  wallet: { balance: 100 }, walletTransactions: [],
}]
const pricing = {
  id: 'default', manualCreditMaxAmount: '200.00', advanceMaxOpenTotal: '400.00', currency: 'EGP',
}

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
const bad = (body: unknown, status: number) => ({ ok: false, status, json: async () => body })

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(<QueryClientProvider client={client}><WalletsPage /></QueryClientProvider>)
}

describe('WalletsPage manual credit modal', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    localStorage.clear()
    fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return ok({})
      if (String(url).includes('/admin/pricing')) return ok(pricing)
      if (String(url).includes('/admin/advances')) return ok([])
      return ok(wallets)
    })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('shows the pricing-driven single-advance limit instead of the stale 500 EGP MVP copy', async () => {
    renderPage()
    await screen.findByText('EGP 100.00')
    fireEvent.click(screen.getByRole('button', { name: 'Add manual credit' }))

    const amount = screen.getByLabelText('Amount') as HTMLInputElement
    expect(amount.max).toBe('200') // manualCreditMaxAmount from /admin/pricing
    expect(amount.max).not.toBe('500')

    const copy = screen.getByText(/Max per single advance/)
    expect(copy.textContent).toContain('EGP 200.00')
    expect(screen.queryByText(/MVP max advance/)).toBeNull()
    expect(screen.queryByText(/500 EGP/)).toBeNull()
  })

  it('explains a 422 (limit exceeded) in Arabic without the English server text', async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return bad({ message: 'Amount exceeds manualCreditMaxAmount (200.00)' }, 422)
      if (String(url).includes('/admin/pricing')) return ok(pricing)
      if (String(url).includes('/admin/advances')) return ok([])
      return ok(wallets)
    })
    renderPage()
    // The modal only pre-selects a captain once the wallets have loaded.
    await screen.findByText('EGP 100.00')
    fireEvent.click(screen.getByRole('button', { name: 'Add manual credit' }))

    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '300' } })
    fireEvent.change(screen.getByPlaceholderText('unique key for retry safety'), { target: { value: 'k1' } })
    fireEvent.change(document.querySelector('textarea.reason-input')!, { target: { value: 'Fuel' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('تجاوز المبلغ الحد المسموح للعملية الواحدة')
    expect(alert.textContent).toContain('صفحة التسعير')
    expect(alert.textContent).not.toContain('exceeds manualCreditMaxAmount')
    await waitFor(() => expect(fetchMock.mock.calls.some((call) => (call[1] as RequestInit | undefined)?.method === 'POST')).toBe(true))
  })
})
