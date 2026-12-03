import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import NotificationsBell from './NotificationsBell'

const items = [
  { id: 'n1', type: 'CAPTAIN_REGISTERED', title: 'New captain awaiting review', body: 'Captain One signed up as a captain.', data: { role: 'CAPTAIN', userId: 'u1' }, readAt: null, createdAt: new Date().toISOString() },
  { id: 'n2', type: 'CLIENT_REGISTERED', title: 'New client registered', body: 'Client One signed up as a client.', data: { role: 'CLIENT', userId: 'u2' }, readAt: null, createdAt: new Date().toISOString() },
]

const api = vi.fn(async (path: string, init?: RequestInit) => {
  if (path.startsWith('/admin/notifications?')) return { items, unreadCount: 2, nextCursor: null }
  if (path.endsWith('/read')) return { marked: 1 }
  if (path.endsWith('/read-all')) return { marked: 2 }
  throw new Error(`unexpected ${path} ${init?.method ?? 'GET'}`)
}) as any

function LocationProbe() {
  const location = useLocation()
  return <span data-testid="location">{location.pathname}</span>
}

describe('NotificationsBell', () => {
  afterEach(() => cleanup())

  it('shows the unread count', async () => {
    render(<MemoryRouter><NotificationsBell api={api} /></MemoryRouter>)
    await waitFor(() => expect(screen.getByTestId('notification-count').textContent).toBe('2'))
  })

  it('marks one notification read and navigates to the captain', async () => {
    api.mockClear()
    render(<MemoryRouter><NotificationsBell api={api} /><LocationProbe /></MemoryRouter>)
    await waitFor(() => expect(screen.getByTestId('notification-count')).toBeTruthy())
    fireEvent.click(screen.getByLabelText('Notifications'))
    await waitFor(() => expect(screen.getByText('New captain awaiting review')).toBeTruthy())
    fireEvent.click(screen.getByText('New captain awaiting review'))
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/captains/u1'))
    expect(api).toHaveBeenCalledWith('/admin/notifications/n1/read', { method: 'PATCH' })
  })

  it('marks everything as read', async () => {
    api.mockClear()
    render(<MemoryRouter><NotificationsBell api={api} /></MemoryRouter>)
    await waitFor(() => expect(screen.getByTestId('notification-count')).toBeTruthy())
    fireEvent.click(screen.getByLabelText('Notifications'))
    fireEvent.click(screen.getByText('Mark all as read'))
    await waitFor(() => expect(screen.queryByTestId('notification-count')).toBeNull())
    expect(api).toHaveBeenCalledWith('/admin/notifications/read-all', { method: 'POST' })
  })

  it('renders ADVANCE_REQUESTED in Arabic without the raw enum and opens the requests page', async () => {
    const advanceApi = vi.fn(async (path: string, init?: RequestInit) => {
      if (path.startsWith('/admin/notifications?')) {
        return {
          items: [{
            id: 'n9', type: 'ADVANCE_REQUESTED',
            title: 'ADVANCE_REQUESTED', body: 'Captain One requested an advance of 150.00 EGP.',
            data: { requestId: 'req1', captainId: 'cap1', amount: '150.00' },
            readAt: null, createdAt: new Date().toISOString(),
          }],
          unreadCount: 1, nextCursor: null,
        }
      }
      if (path.endsWith('/read')) return { marked: 1 }
      throw new Error(`unexpected ${path} ${init?.method ?? 'GET'}`)
    }) as any

    render(<MemoryRouter><NotificationsBell api={advanceApi} /><LocationProbe /></MemoryRouter>)
    await waitFor(() => expect(screen.getByTestId('notification-count')).toBeTruthy())
    fireEvent.click(screen.getByLabelText('Notifications'))

    await waitFor(() => expect(screen.getByText('طلب سلفة جديد')).toBeTruthy())
    expect(screen.getByText(/طلب سلفة بمبلغ 150\.00 EGP/)).toBeTruthy()
    // Neither the raw enum nor the server's English draft may be shown.
    expect(screen.queryByText(/ADVANCE_REQUESTED/)).toBeNull()
    expect(screen.queryByText(/requested an advance/)).toBeNull()

    fireEvent.click(screen.getByText('طلب سلفة جديد'))
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/advance-requests'))
    expect(advanceApi).toHaveBeenCalledWith('/admin/notifications/n9/read', { method: 'PATCH' })
  })

  it('opens the SOS page from an SOS notification', async () => {
    const sosApi = vi.fn(async (path: string, init?: RequestInit) => {
      if (path.startsWith('/admin/notifications?')) {
        return {
          items: [{
            id: 'n10', type: 'SOS_ALERT',
            title: '🚨 تنبيه استغاثة من كابتن', body: 'Captain One أرسل تنبيه استغاثة.',
            data: { sosId: 'sos1', captainId: 'cap1' },
            readAt: null, createdAt: new Date().toISOString(),
          }],
          unreadCount: 1, nextCursor: null,
        }
      }
      if (path.endsWith('/read')) return { marked: 1 }
      throw new Error(`unexpected ${path} ${init?.method ?? 'GET'}`)
    }) as any

    render(<MemoryRouter><NotificationsBell api={sosApi} /><LocationProbe /></MemoryRouter>)
    await waitFor(() => expect(screen.getByTestId('notification-count')).toBeTruthy())
    fireEvent.click(screen.getByLabelText('Notifications'))

    fireEvent.click(await screen.findByText('🚨 تنبيه استغاثة من كابتن'))
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/sos'))
    expect(sosApi).toHaveBeenCalledWith('/admin/notifications/n10/read', { method: 'PATCH' })
  })

  it('renders a support ticket notification in Arabic and opens the support page', async () => {
    const supportApi = vi.fn(async (path: string, init?: RequestInit) => {
      if (path.startsWith('/admin/notifications?')) {
        return {
          items: [{
            id: 'n11', type: 'SUPPORT_TICKET',
            title: 'Support ticket reply', body: 'Client One replied to "Wallet issue".',
            data: { ticketId: 't1', kind: 'USER_REPLY', subject: 'Wallet issue', userId: 'u1' },
            readAt: null, createdAt: new Date().toISOString(),
          }],
          unreadCount: 1, nextCursor: null,
        }
      }
      if (path.endsWith('/read')) return { marked: 1 }
      throw new Error(`unexpected ${path} ${init?.method ?? 'GET'}`)
    }) as any

    render(<MemoryRouter><NotificationsBell api={supportApi} /><LocationProbe /></MemoryRouter>)
    await waitFor(() => expect(screen.getByTestId('notification-count')).toBeTruthy())
    fireEvent.click(screen.getByLabelText('Notifications'))

    expect(await screen.findByText('رد جديد على تذكرة دعم')).toBeTruthy()
    expect(screen.queryByText(/support ticket reply/i)).toBeNull()
    fireEvent.click(screen.getByText('رد جديد على تذكرة دعم'))
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/support'))
  })
})
