import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import AdvanceRequestsPage from './AdvanceRequestsPage'
import type { AdvanceRequestRow } from './advance-requests-view'

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
const bad = (body: unknown, status: number) => ({ ok: false, status, json: async () => body })

const row = (overrides: Partial<AdvanceRequestRow> = {}): AdvanceRequestRow => ({
  id: 'req1',
  captainId: 'cap1',
  amount: 150,
  currency: 'EGP',
  reason: 'Fuel money',
  status: 'PENDING',
  adminNote: null,
  advanceId: null,
  reviewedByAdminId: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  reviewedAt: null,
  captain: {
    id: 'cap1', name: 'Captain One', email: 'cap@example.com', phone: null,
    walletBalance: 250, openAdvanceTotal: 150, completedTrips: 12, successfulTopUps: 4,
  },
  ...overrides,
})

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(<QueryClientProvider client={client}><AdvanceRequestsPage /></QueryClientProvider>)
}

const getCalls = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls.filter((call) => !(call[1] as RequestInit | undefined)?.method)
const postCalls = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls.filter((call) => (call[1] as RequestInit | undefined)?.method === 'POST')

describe('AdvanceRequestsPage', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    localStorage.clear()
    fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return ok({})
      return ok([row()])
    })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('lists requests with amount, reason, wallet balance and open advances from the list API', async () => {
    renderPage()

    expect(await screen.findByText('Captain One')).toBeTruthy()
    expect(screen.getByText('Fuel money')).toBeTruthy()
    expect(screen.getByText('EGP 250.00')).toBeTruthy() // wallet balance
    // amount + open advances share the fixture value (150), so both cells must exist.
    expect(screen.getAllByText('EGP 150.00').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText('COMPLETED TRIPS')).toBeTruthy()
    expect(screen.getByText('SUCCESSFUL TOP-UPS')).toBeTruthy()
    expect(screen.getByText('12')).toBeTruthy()
    expect(screen.getByText('4')).toBeTruthy()
    expect(screen.getByText('Pending', { selector: 'span.status' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'موافقة' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'رفض' })).toBeTruthy()
    expect(getCalls(fetchMock).some((call) => String(call[0]).includes('/admin/advance-requests?take=200'))).toBe(true)
  })

  it('refetches the list with the selected status filter', async () => {
    renderPage()
    await screen.findByText('Captain One')

    fireEvent.change(screen.getByLabelText('Filter advance requests by status'), { target: { value: 'PENDING' } })

    await waitFor(() => expect(getCalls(fetchMock).some((call) => String(call[0]).includes('status=PENDING'))).toBe(true))
  })

  it('narrows the list with the captain/reason search box', async () => {
    renderPage()
    await screen.findByText('Captain One')

    fireEvent.change(screen.getByLabelText('Search advance requests'), { target: { value: 'nobody-here' } })
    await waitFor(() => expect(screen.getByText('No advance requests match this filter.')).toBeTruthy())

    fireEvent.change(screen.getByLabelText('Search advance requests'), { target: { value: 'fuel' } })
    await waitFor(() => expect(screen.getByText('Fuel money')).toBeTruthy())
  })

  it('approves a request through a confirmation modal with an optional note', async () => {
    renderPage()
    await screen.findByText('Captain One')

    fireEvent.click(screen.getByRole('button', { name: 'موافقة' }))
    // The confirmation must show the amount before committing.
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('سيُضاف مبلغ')
    expect(dialog.textContent).toContain('EGP 150.00')

    fireEvent.change(screen.getByPlaceholderText('مثال: تمت الموافقة بعد مراجعة الرصيد'), { target: { value: 'ok' } })
    fireEvent.click(screen.getByRole('button', { name: /تأكيد الموافقة/ }))

    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('تمت الموافقة على طلب السلفة'))
    const posts = postCalls(fetchMock)
    expect(posts.some((call) => String(call[0]).includes('/admin/advance-requests/req1/approve'))).toBe(true)
    const approve = posts.find((call) => String(call[0]).includes('/approve'))!
    expect(JSON.parse((approve[1] as RequestInit).body as string)).toEqual({ note: 'ok' })
    // The list refreshes after the action.
    await waitFor(() => expect(getCalls(fetchMock).length).toBeGreaterThanOrEqual(2))
  })

  it('keeps the reject confirmation disabled until a reason is typed, then sends it', async () => {
    renderPage()
    await screen.findByText('Captain One')

    fireEvent.click(screen.getByRole('button', { name: 'رفض' }))
    const confirm = screen.getByRole('button', { name: 'تأكيد الرفض' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)

    fireEvent.change(screen.getByPlaceholderText('مثال: تجاوز إجمالي السلف المفتوحة المسموح'), { target: { value: 'Too much debt' } })
    expect((screen.getByRole('button', { name: 'تأكيد الرفض' }) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الرفض' }))

    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('تم رفض طلب السلفة'))
    const reject = postCalls(fetchMock).find((call) => String(call[0]).includes('/reject'))!
    expect(JSON.parse((reject[1] as RequestInit).body as string)).toEqual({ reason: 'Too much debt' })
  })

  it('explains a 409 (already reviewed) in Arabic and refreshes the list', async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return bad({ message: 'Advance request is already approved' }, 409)
      return ok([row()])
    })
    renderPage()
    await screen.findByText('Captain One')

    fireEvent.click(screen.getByRole('button', { name: 'موافقة' }))
    fireEvent.click(screen.getByRole('button', { name: /تأكيد الموافقة/ }))

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('تمت مراجعة هذا الطلب بالفعل')
    expect(alert.textContent).toContain('تحديث القائمة')
    await waitFor(() => expect(getCalls(fetchMock).length).toBeGreaterThanOrEqual(2))
  })

  it('explains a 422 (limits changed) in Arabic and refreshes the list', async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return bad({ message: 'Amount exceeds manualCreditMaxAmount (200.00)' }, 422)
      return ok([row()])
    })
    renderPage()
    await screen.findByText('Captain One')

    fireEvent.click(screen.getByRole('button', { name: 'موافقة' }))
    fireEvent.click(screen.getByRole('button', { name: /تأكيد الموافقة/ }))

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('تغيرت حدود السلفة')
    expect(alert.textContent).toContain('صفحة التسعير')
    await waitFor(() => expect(getCalls(fetchMock).length).toBeGreaterThanOrEqual(2))
  })
})
