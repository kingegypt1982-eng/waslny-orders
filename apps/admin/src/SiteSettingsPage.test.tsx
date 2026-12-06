import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import SiteSettingsPage from './SiteSettingsPage'

const settings = {
  id: 'default',
  facebookUrl: 'https://facebook.com/old',
  instagramUrl: null,
  tiktokUrl: null,
  whatsappNumber: '201012345678',
  supportEmail: 'old@wasalny.app',
  updatedAt: '2026-12-06T00:00:00Z',
}

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}><SiteSettingsPage /></QueryClientProvider>)
}

describe('SiteSettingsPage', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    localStorage.clear()
    fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (!init?.method) return ok(settings)
      return ok({ ...settings, ...JSON.parse(init.body as string) })
    })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('loads the singleton row and saves the exact public fields', async () => {
    renderPage()

    const facebook = await waitFor(() => {
      const input = screen.getByLabelText(/Facebook page URL/) as HTMLInputElement
      expect(input.value).toBe('https://facebook.com/old')
      return input
    })
    fireEvent.change(facebook, { target: { value: '  https://facebook.com/wasalny  ' } })
    fireEvent.change(screen.getByLabelText(/WhatsApp support number/), {
      target: { value: ' +20 101 234 5678 ' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Save settings/ }))

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/admin/site-settings'),
        expect.objectContaining({ method: 'PUT' }),
      ),
    )
    const put = fetchMock.mock.calls.find((call) => (call[1] as RequestInit | undefined)?.method === 'PUT')!
    expect(JSON.parse(put[1].body as string)).toEqual({
      facebookUrl: 'https://facebook.com/wasalny',
      instagramUrl: null,
      tiktokUrl: null,
      whatsappNumber: '+20 101 234 5678',
      supportEmail: 'old@wasalny.app',
    })
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain('تم حفظ إعدادات الموقع'),
    )
  })

  it('blocks an http link before calling the API', async () => {
    renderPage()

    const facebook = await waitFor(() => {
      const input = screen.getByLabelText(/Facebook page URL/) as HTMLInputElement
      expect(input.value).toBe('https://facebook.com/old')
      return input
    })
    fireEvent.change(facebook, { target: { value: 'http://facebook.com/wasalny' } })
    fireEvent.click(screen.getByRole('button', { name: /Save settings/ }))

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('https'))
    expect(fetchMock.mock.calls.some((call) => (call[1] as RequestInit | undefined)?.method === 'PUT')).toBe(false)
  })
})
