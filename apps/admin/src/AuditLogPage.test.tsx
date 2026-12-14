import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import AuditLogPage from './AuditLogPage'

const admins = {
  items: [
    { userId: 'u1', name: 'Mona Owner', email: 'mona@example.com' },
    { userId: 'u2', name: 'Omar Scoped', email: 'omar@example.com' },
  ],
}

const entry = (overrides: Record<string, unknown>) => ({
  id: 'a1',
  adminId: 'u1',
  method: 'PATCH',
  route: '/admin/orders/:id',
  targetId: 'order-1',
  statusCode: 200,
  outcome: 'SUCCESS',
  bodySummary: { status: 'DELIVERED' },
  ip: '127.0.0.1',
  userAgent: 'vitest',
  createdAt: '2026-12-10T12:00:00.000Z',
  ...overrides,
})

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <AuditLogPage />
    </QueryClientProvider>,
  )
}

describe('AuditLogPage', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    fetchMock = vi.fn(async (url: string) => {
      const path = String(url)
      if (path.includes('/admin/admins')) return ok(admins)
      if (path.includes('cursor=c1')) {
        return ok({
          items: [entry({ id: 'a2', route: '/admin/sos/settings', adminId: 'u2', outcome: 'DENIED', statusCode: 403 })],
          nextCursor: null,
        })
      }
      return ok({
        items: [entry({})],
        nextCursor: 'c1',
      })
    })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('resolves admin names and renders the request outcome', async () => {
    renderPage()
    expect(await screen.findByText('/admin/orders/:id')).toBeTruthy()
    expect(screen.getAllByText('Mona Owner').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Success').length).toBeGreaterThan(0)
    expect(screen.getByText('{"status":"DELIVERED"}')).toBeTruthy()
  })

  it('sends the outcome filter to the API', async () => {
    renderPage()
    await screen.findByText('/admin/orders/:id')
    fireEvent.change(screen.getByLabelText('Filter by outcome'), { target: { value: 'DENIED' } })

    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes('outcome=DENIED'))).toBe(true)
    })
  })

  it('loads the next cursor page and keeps earlier entries', async () => {
    renderPage()
    await screen.findByText('/admin/orders/:id')
    fireEvent.click(screen.getByRole('button', { name: /Load older entries/i }))

    await waitFor(() => {
      expect(screen.getByText('/admin/sos/settings')).toBeTruthy()
    })
    expect(screen.getByText('/admin/orders/:id')).toBeTruthy()
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('cursor=c1'))).toBe(true)
  })
})
