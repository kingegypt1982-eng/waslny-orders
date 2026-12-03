import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import SosPage from './SosPage'

const rows = [
  {
    id: 'sos1',
    status: 'ACTIVE',
    latitude: 30.1,
    longitude: 31.2,
    accuracy: 6,
    note: null,
    createdAt: '2026-01-01T00:00:00Z',
    acknowledgedAt: null,
    resolvedAt: null,
    resolutionNote: null,
    user: { id: 'c1', name: 'Captain One', phone: '01000000000' },
    order: { id: 'o1', reference: 'REF-1', status: 'ON_THE_WAY' },
  },
]

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <SosPage />
    </QueryClientProvider>,
  )
}

describe('SosPage', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    localStorage.clear()
    fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/admin/sos/settings')) {
        if (init?.method === 'PATCH') return ok({ emergencyNumber1: '122', emergencyNumber2: '123' })
        return ok({ emergencyNumber1: '122', emergencyNumber2: '123' })
      }
      if (init?.method === 'POST') return ok({ id: 'sos1', status: 'ACKNOWLEDGED' })
      return ok({ items: rows, nextCursor: null })
    })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('shows the active alert with a prominent banner and a map link', async () => {
    renderPage()
    expect(await screen.findByText('1 active SOS alert')).toBeTruthy()
    expect(screen.getByText('Captain One')).toBeTruthy()
    expect(screen.getByText('REF-1')).toBeTruthy()
    expect(screen.getByRole('link', { name: /Open map/ }).getAttribute('href')).toContain(
      'google.com/maps',
    )
  })

  it('acknowledges an alert through the admin endpoint', async () => {
    renderPage()
    const button = await screen.findByRole('button', { name: 'Acknowledge' })
    fireEvent.click(button)
    await waitFor(() => {
      const call = fetchMock.mock.calls.find((entry) => String(entry[0]).endsWith('/admin/sos/sos1/acknowledge'))
      expect(call).toBeTruthy()
      expect((call![1] as RequestInit).method).toBe('POST')
    })
  })

  it('resolves an alert with a note', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Resolve' }))
    expect(await screen.findByText('Close this SOS alert?')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Resolution note'), {
      target: { value: 'Captain reached safely' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Resolve alert/ }))
    await waitFor(() => {
      const call = fetchMock.mock.calls.find((entry) => String(entry[0]).endsWith('/admin/sos/sos1/resolve'))
      expect(call).toBeTruthy()
      expect(JSON.parse((call![1] as RequestInit).body as string)).toEqual({
        note: 'Captain reached safely',
      })
    })
  })

  it('validates emergency numbers before saving', async () => {
    renderPage()
    const first = await screen.findByLabelText('Emergency number 1')
    fireEvent.change(first, { target: { value: 'abc' } })
    fireEvent.click(screen.getByRole('button', { name: /Save numbers/ }))
    expect(await screen.findByText(/number 1 must contain 2-15 digits/)).toBeTruthy()
    expect(
      fetchMock.mock.calls.some((entry) => (entry[1] as RequestInit | undefined)?.method === 'PATCH'),
    ).toBe(false)
  })

  it('arms alert audio on the first user interaction', async () => {
    const connect = () => ({ connect: () => ({ connect: () => undefined }) })
    class FakeAudioContext {
      state = 'suspended'
      currentTime = 0
      destination = {}
      resume = vi.fn(async () => {
        this.state = 'running'
      })
      createOscillator = () => ({
        type: 'sine',
        frequency: { setValueAtTime: vi.fn() },
        connect,
        start: vi.fn(),
        stop: vi.fn(),
      })
      createGain = () => ({
        gain: {
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect,
      })
    }
    vi.stubGlobal('AudioContext', FakeAudioContext)

    renderPage()
    expect(await screen.findByText(/Click anywhere to enable the alert sound/)).toBeTruthy()
    fireEvent.pointerDown(window)
    await waitFor(() =>
      expect(screen.queryByText(/Click anywhere to enable the alert sound/)).toBeNull(),
    )
  })
})
