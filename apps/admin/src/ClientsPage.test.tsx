import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { ClientsPage } from './Dashboard'
import { renderWithAccess } from './test-access'

const client = {
  id: 'client-1',
  name: 'Client One',
  email: 'client@example.com',
  phone: '01012345678',
  suspendedAt: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  _count: { clientOrders: 2 },
}

const ticket = {
  id: 't-client',
  subject: 'Wallet question',
  category: 'WALLET',
  status: 'ANSWERED',
  orderId: null,
  lastActivityAt: '2026-12-14T09:00:00.000Z',
  createdAt: '2026-12-13T09:00:00.000Z',
  initiatedByAdmin: true,
  user: { id: 'client-1', name: 'Client One', email: 'client@example.com', role: 'CLIENT' },
  order: null,
  messages: [],
  _count: { messages: 2 },
}

function handler(url: string) {
  if (url.includes('/admin/clients')) return [client]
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

describe('ClientsPage support actions', () => {
  it('lets SUPPORT/EDIT message a client and lists their latest tickets', async () => {
    const { fetchMock } = renderWithAccess(<ClientsPage />, {
      path: '/clients',
      sections: [{ section: 'SUPPORT', level: 'EDIT' }],
      handler,
    })

    const message = await screen.findByRole('button', { name: /إرسال رسالة/ })
    fireEvent.click(message)
    expect(await screen.findByRole('dialog', { name: 'إرسال رسالة' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'إغلاق' }))

    fireEvent.click(screen.getByRole('button', { name: 'آخر التذاكر' }))
    expect(await screen.findByText('Wallet question')).toBeTruthy()
    expect(screen.getByText('بدأها الأدمن')).toBeTruthy()
    const link = screen.getByRole('link', { name: 'فتح التذكرة' }) as HTMLAnchorElement
    expect(link.getAttribute('href')).toBe('/support?ticket=t-client')

    await waitFor(() =>
      expect(
        getCalls(fetchMock).some((call) => String(call[0]).includes('userId=client-1')),
      ).toBe(true),
    )
  })

  it('hides messaging from SUPPORT/VIEW while keeping contact and ticket history', async () => {
    renderWithAccess(<ClientsPage />, {
      path: '/clients',
      sections: [{ section: 'SUPPORT', level: 'VIEW' }],
      handler,
    })

    expect(await screen.findByRole('link', { name: /اتصال/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /إرسال رسالة/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'آخر التذاكر' }))
    expect(await screen.findByText('Wallet question')).toBeTruthy()
  })

  it('keeps the clients table usable without a ticket click', async () => {
    renderWithAccess(<ClientsPage />, {
      path: '/clients',
      sections: [{ section: 'SUPPORT', level: 'EDIT' }],
      handler,
    })

    expect(await screen.findByText('Client One')).toBeTruthy()
    expect(screen.getByText('client@example.com')).toBeTruthy()
  })
})
