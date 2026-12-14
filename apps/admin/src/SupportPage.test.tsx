import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import SupportPage from './SupportPage'
import type { SupportDetail, SupportRow } from './support-view'

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })

const row = (overrides: Partial<SupportRow> = {}): SupportRow => ({
  id: 't1',
  subject: 'Wallet issue',
  category: 'PAYMENT',
  status: 'OPEN',
  orderId: null,
  lastActivityAt: '2026-12-03T10:00:00.000Z',
  createdAt: '2026-12-03T09:00:00.000Z',
  user: { id: 'u1', name: 'Client One', email: 'client@example.com', role: 'CLIENT' },
  order: null,
  messages: [{ body: 'I was charged twice.', isAdmin: false, createdAt: '2026-12-03T09:00:00.000Z' }],
  _count: { messages: 1 },
  ...overrides,
})

const detail: SupportDetail = {
  ...row(),
  messages: [
    {
      id: 'm1', body: 'I was charged twice.', isAdmin: false,
      createdAt: '2026-12-03T09:00:00.000Z',
      sender: { id: 'u1', name: 'Client One', role: 'CLIENT' },
    },
    {
      id: 'm2', body: 'We are checking this now.', isAdmin: true,
      createdAt: '2026-12-03T09:30:00.000Z',
      sender: { id: 'admin', name: 'Admin', role: 'ADMIN' },
    },
  ],
}

function renderPage(path = '/support') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <SupportPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const getCalls = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls.filter((call) => !(call[1] as RequestInit | undefined)?.method)
const postCalls = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls.filter((call) => (call[1] as RequestInit | undefined)?.method === 'POST')

describe('SupportPage', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    localStorage.clear()
    fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/admin/support/tickets?')) return ok({ items: [row()], nextCursor: null })
      if (url.endsWith('/admin/support/tickets/t1')) return ok(detail)
      if (url.endsWith('/reply')) return ok(detail)
      return ok(detail)
    })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('lists tickets and opens the first conversation automatically', async () => {
    renderPage()

    expect((await screen.findAllByText('Wallet issue')).length).toBeGreaterThan(0)
    expect((await screen.findAllByText('I was charged twice.')).length).toBeGreaterThan(0)
    expect(await screen.findByText('We are checking this now.')).toBeTruthy()
    expect(screen.getAllByText(/Client One/).length).toBeGreaterThan(0)
    expect(getCalls(fetchMock).some((call) => String(call[0]).includes('/admin/support/tickets?limit=100'))).toBe(true)
  })

  it('filters by status and searches on the server', async () => {
    renderPage()
    await screen.findAllByText('Wallet issue')

    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    await waitFor(() =>
      expect(getCalls(fetchMock).some((call) => String(call[0]).includes('status=OPEN'))).toBe(true),
    )

    fireEvent.change(screen.getByLabelText('Search support tickets'), { target: { value: 'wallet' } })
    await waitFor(() =>
      expect(getCalls(fetchMock).some((call) => String(call[0]).includes('search=wallet'))).toBe(true),
    )
  })

  it('sends an admin reply and closes the ticket', async () => {
    renderPage()
    await screen.findByText('We are checking this now.')

    fireEvent.change(screen.getByLabelText('Reply to ticket'), {
      target: { value: 'The duplicate charge was refunded.' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Send reply/ }))

    await waitFor(() => {
      const reply = postCalls(fetchMock).find((call) => String(call[0]).includes('/t1/reply'))
      expect(reply).toBeTruthy()
      expect(JSON.parse((reply![1] as RequestInit).body as string)).toEqual({
        body: 'The duplicate charge was refunded.',
      })
    })

    fireEvent.click(screen.getByRole('button', { name: /Close ticket/ }))
    await waitFor(() =>
      expect(postCalls(fetchMock).some((call) => String(call[0]).includes('/t1/close'))).toBe(true),
    )
  })

  it('shows a validation error instead of sending an empty reply', async () => {
    renderPage()
    await screen.findByText('We are checking this now.')

    fireEvent.click(screen.getByRole('button', { name: /Send reply/ }))
    expect(await screen.findByText('Write a reply first.')).toBeTruthy()
    expect(postCalls(fetchMock).some((call) => String(call[0]).includes('/reply'))).toBe(false)
  })

  it('opens the ticket named in the ?ticket= deep link', async () => {
    const second = {
      ...detail,
      id: 't2',
      subject: 'Second ticket',
      messages: [
        {
          id: 'm3',
          body: 'Deep linked conversation.',
          isAdmin: false,
          createdAt: '2026-12-04T09:00:00.000Z',
          sender: { id: 'u1', name: 'Client One', role: 'CLIENT' },
        },
      ],
    }
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('/admin/support/tickets?')) return ok({ items: [row()], nextCursor: null })
      if (url.endsWith('/admin/support/tickets/t2')) return ok(second)
      return ok(detail)
    })

    renderPage('/support?ticket=t2')

    expect(await screen.findByText('Deep linked conversation.')).toBeTruthy()
    expect(screen.getAllByText('Second ticket').length).toBeGreaterThan(0)
    expect(
      getCalls(fetchMock).some((call) => String(call[0]).endsWith('/admin/support/tickets/t2')),
    ).toBe(true)
  })

  it('marks admin-started tickets and links their order', async () => {
    const adminRow = row({
      initiatedByAdmin: true,
      orderId: 'o1',
      order: { id: 'o1', reference: 'ORD-1001', status: 'PICKED_UP' },
    })
    const adminDetail = {
      ...detail,
      initiatedByAdmin: true,
      createdByAdminId: 'admin-1',
      orderId: 'o1',
      order: { id: 'o1', reference: 'ORD-1001', status: 'PICKED_UP' },
    }
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('/admin/support/tickets?')) {
        return ok({ items: [adminRow], nextCursor: null })
      }
      return ok(adminDetail)
    })

    renderPage()

    expect((await screen.findAllByText('بدأها الأدمن')).length).toBeGreaterThan(0)
    const orderLink = (await screen.findByRole('link', {
      name: /الطلب ORD-1001/,
    })) as HTMLAnchorElement
    expect(orderLink.getAttribute('href')).toBe('/orders?orderId=o1')
  })
})
