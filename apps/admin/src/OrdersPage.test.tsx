import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { OrdersPage } from './Dashboard'
import { renderWithAccess } from './test-access'

const order = {
  id: 'order-1',
  reference: 'ORD-1001',
  status: 'PICKED_UP',
  pickupLabel: 'Nasr City',
  deliveryLabel: 'Maadi',
  price: 75,
  createdAt: '2026-12-14T10:00:00.000Z',
  client: { id: 'client-1', name: 'Client One', email: 'client@example.com', phone: '01012345678' },
  captain: { id: 'captain-1', name: 'Captain One', phone: '+201112223334' },
}

const ticket = {
  id: 't-order',
  subject: 'Order delay',
  category: 'TRIP',
  status: 'OPEN',
  orderId: 'order-1',
  lastActivityAt: '2026-12-14T10:30:00.000Z',
  createdAt: '2026-12-14T10:30:00.000Z',
  initiatedByAdmin: false,
  user: { id: 'client-1', name: 'Client One', email: 'client@example.com', role: 'CLIENT' },
  order: { id: 'order-1', reference: 'ORD-1001', status: 'PICKED_UP' },
  messages: [],
  _count: { messages: 0 },
}

function handler(url: string) {
  if (url.includes('/admin/orders')) return [order]
  if (url.includes('/admin/captains')) return []
  if (url.includes('/admin/support/tickets?')) return { items: [ticket], nextCursor: null }
  return { items: [], nextCursor: null }
}

const getCalls = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls.filter((call) => !(call[1] as RequestInit | undefined)?.method)

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe('OrdersPage contact cards', () => {
  it('shows client/captain contacts and the order tickets for SUPPORT viewers', async () => {
    const { fetchMock } = renderWithAccess(<OrdersPage />, {
      path: '/orders',
      sections: [
        { section: 'OPERATIONS', level: 'VIEW' },
        { section: 'SUPPORT', level: 'VIEW' },
      ],
      handler,
    })

    fireEvent.click(await screen.findByRole('button', { name: 'تفاصيل الطلب ORD-1001' }))

    expect(await screen.findByText('01012345678')).toBeTruthy()
    expect(screen.getByText('+201112223334')).toBeTruthy()
    expect(screen.getAllByRole('link', { name: /اتصال/ }).length).toBe(2)
    expect(screen.getAllByRole('link', { name: /واتساب/ }).length).toBe(2)
    expect(screen.queryByRole('button', { name: /مراسلة/ })).toBeNull()

    expect(await screen.findByText('تذاكر هذا الطلب')).toBeTruthy()
    expect(await screen.findByText('Order delay')).toBeTruthy()
    expect(screen.getByText('العميل')).toBeTruthy()
    const ticketLink = screen.getByRole('link', { name: 'فتح التذكرة' }) as HTMLAnchorElement
    expect(ticketLink.getAttribute('href')).toBe('/support?ticket=t-order')

    await waitFor(() =>
      expect(
        getCalls(fetchMock).some((call) => String(call[0]).includes('orderId=order-1')),
      ).toBe(true),
    )
  })

  it('hides the ticket history from OPERATIONS-only admins', async () => {
    const { fetchMock } = renderWithAccess(<OrdersPage />, {
      path: '/orders',
      sections: [{ section: 'OPERATIONS', level: 'EDIT' }],
      handler,
    })

    fireEvent.click(await screen.findByRole('button', { name: 'تفاصيل الطلب ORD-1001' }))

    expect(await screen.findByText('01012345678')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /مراسلة/ })).toBeNull()
    expect(screen.queryByText('تذاكر هذا الطلب')).toBeNull()
    expect(
      getCalls(fetchMock).some((call) => String(call[0]).includes('orderId=order-1')),
    ).toBe(false)
  })

  it('opens the linked order directly from the support page deep link', async () => {
    renderWithAccess(<OrdersPage />, {
      path: '/orders?orderId=order-1',
      sections: [
        { section: 'OPERATIONS', level: 'VIEW' },
        { section: 'SUPPORT', level: 'EDIT' },
      ],
      handler,
    })

    expect(await screen.findByText('01012345678')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'مراسلة' }).length).toBe(2)
    expect(await screen.findByText('تذاكر هذا الطلب')).toBeTruthy()
  })
})
