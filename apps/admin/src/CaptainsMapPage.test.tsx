import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import type { ReactNode } from 'react'
import CaptainsMapPage from './CaptainsMapPage'
import type { CaptainMapResponse } from './captain-map-view'

vi.mock('react-leaflet', async () => {
  const React = await import('react')
  const passthrough = (props: { children?: ReactNode }) =>
    React.createElement('div', null, props.children)
  return {
    MapContainer: (props: { children?: ReactNode; center?: [number, number] }) =>
      React.createElement(
        'div',
        {
          'data-testid': 'captains-leaflet',
          'data-center': (props.center ?? []).join(','),
        },
        props.children,
      ),
    TileLayer: () => null,
    CircleMarker: (props: { children?: ReactNode }) =>
      React.createElement('div', { 'data-testid': 'captain-marker' }, props.children),
    Popup: passthrough,
    useMap: () => ({
      setView: vi.fn(),
      fitBounds: vi.fn(),
      getZoom: () => 12,
    }),
  }
})

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

function payload(): CaptainMapResponse {
  return {
    summary: { active: 2, busy: 1, inactive: 2, noLocation: 1, total: 6 },
    captains: [
      {
        id: 'busy-1',
        name: 'محمود علي',
        vehicleType: 'Van',
        rating: 4.6,
        status: 'BUSY',
        lat: 30.05,
        lng: 31.24,
        lastSeenAt: minutesAgo(2),
        activeOrderId: 'ord_9',
        inactiveReason: null,
      },
      {
        id: 'active-1',
        name: 'أحمد محمد',
        vehicleType: 'Motorcycle',
        rating: 4.9,
        status: 'ACTIVE',
        lat: 30.04,
        lng: 31.23,
        lastSeenAt: minutesAgo(3),
        activeOrderId: null,
        inactiveReason: null,
      },
      {
        id: 'active-2',
        name: 'سامح حسن',
        vehicleType: 'BIKE',
        rating: 4.2,
        status: 'ACTIVE',
        lat: 30.02,
        lng: 31.21,
        lastSeenAt: minutesAgo(1),
        activeOrderId: null,
        inactiveReason: null,
      },
      {
        id: 'offline-1',
        name: 'خالد سمير',
        vehicleType: 'Car',
        rating: 3.8,
        status: 'INACTIVE',
        lat: 30.06,
        lng: 31.25,
        lastSeenAt: minutesAgo(4),
        activeOrderId: null,
        inactiveReason: 'OFFLINE',
      },
      {
        id: 'stale-1',
        name: 'وليد فتحي',
        vehicleType: 'Truck',
        rating: 4.0,
        status: 'INACTIVE',
        lat: 30.01,
        lng: 31.2,
        lastSeenAt: minutesAgo(60),
        activeOrderId: null,
        inactiveReason: 'STALE',
      },
      // A broken client/API value must never reach the map.
      {
        id: 'invalid-1',
        name: 'وهمي',
        vehicleType: null,
        rating: 0,
        status: 'ACTIVE',
        lat: 0,
        lng: 0,
        lastSeenAt: minutesAgo(1),
        activeOrderId: null,
        inactiveReason: null,
      },
    ],
  }
}

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <CaptainsMapPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('CaptainsMapPage', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('wasalny-admin-token', 'test-token')
    fetchMock = vi.fn(async () => ok(payload()))
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('loads the fleet once, shows the counters and sorts the sidebar with BUSY first', async () => {
    renderPage()

    const list = await screen.findByRole('list', { name: 'قائمة الكباتن' })
    await within(list).findByText('محمود علي')
    expect(within(list).getAllByRole('button')[0].textContent).toContain('محمود علي')
    expect(within(list).getAllByRole('button')).toHaveLength(5)

    expect(screen.getByRole('button', { name: 'نشط 2' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'مشغول 1' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'غير نشط 2' })).toBeTruthy()
    expect(screen.getByText('بدون موقع')).toBeTruthy()
    expect(screen.getAllByTestId('captain-marker')).toHaveLength(5)
    expect(screen.getByText(/^آخر تحديث: /)).toBeTruthy()
    expect(within(list).queryByText('وهمي')).toBeNull()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/admin/captains/map?take=500')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-token')
  })

  it('opens the captain popup content with Arabic labels and management links', async () => {
    renderPage()
    await screen.findByRole('list', { name: 'قائمة الكباتن' })
    await screen.findAllByText('محمود علي')

    expect(screen.getAllByText('دراجة نارية').length).toBeGreaterThan(0)
    expect(screen.getByText('غير نشط: آخر موقع قديم')).toBeTruthy()
    expect(screen.getAllByText(/منذ 3 دقائق/).length).toBeGreaterThan(0)
    expect(screen.getByText(/الطلب النشط/)).toBeTruthy()

    const links = screen.getAllByRole('link', { name: /فتح صفحة الكابتن/ })
    expect(links[0].getAttribute('href')).toBe('/captains/busy-1')
  })

  it('toggles ACTIVE visibility without changing its counter or the summary', async () => {
    renderPage()
    const list = await screen.findByRole('list', { name: 'قائمة الكباتن' })
    await within(list).findByText('أحمد محمد')

    fireEvent.click(screen.getByRole('button', { name: 'نشط 2' }))

    await waitFor(() => expect(screen.getAllByTestId('captain-marker')).toHaveLength(3))
    expect(within(list).getAllByRole('button')).toHaveLength(3)
    expect(within(list).queryByText('أحمد محمد')).toBeNull()
    const counter = screen.getByRole('button', { name: 'نشط 2' })
    expect(counter.getAttribute('aria-pressed')).toBe('false')
  })

  it('filters locally by name after the debounce', async () => {
    renderPage()
    const list = await screen.findByRole('list', { name: 'قائمة الكباتن' })

    fireEvent.change(screen.getByLabelText('البحث باسم الكابتن'), { target: { value: 'أحمد' } })

    await waitFor(
      () => expect(screen.getAllByTestId('captain-marker')).toHaveLength(1),
      { timeout: 2500 },
    )
    expect(within(list).getByText('أحمد محمد')).toBeTruthy()
    expect(within(list).queryByText('محمود علي')).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('keeps the last good map and list when a refresh fails', async () => {
    renderPage()
    const list = await screen.findByRole('list', { name: 'قائمة الكباتن' })
    await within(list).findByText('أحمد محمد')

    fetchMock.mockRejectedValueOnce(new Error('network down'))
    fireEvent.click(screen.getByRole('button', { name: 'تحديث' }))

    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByText(/تعذّر تحديث خريطة الكباتن/)).toBeTruthy()
    expect(screen.getAllByTestId('captain-marker')).toHaveLength(5)
    expect(within(list).getByText('أحمد محمد')).toBeTruthy()
    expect(screen.getByText(/^آخر تحديث: /)).toBeTruthy()
  })

  it('shows the Giza fallback and the empty message when no captain has a location', async () => {
    fetchMock.mockResolvedValue(
      ok({
        summary: { active: 0, busy: 0, inactive: 0, noLocation: 3, total: 3 },
        captains: [],
      }),
    )
    renderPage()

    expect((await screen.findAllByText('لا يوجد كباتن بمواقع حالياً')).length).toBeGreaterThan(0)
    expect(screen.getByTestId('captains-leaflet').getAttribute('data-center')).toBe('30.0131,31.2089')
    expect(screen.queryAllByTestId('captain-marker')).toHaveLength(0)
  })
})
