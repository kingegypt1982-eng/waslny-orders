import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import AppUpdatePage from './AppUpdatePage'

const overview = {
  settings: {
    latestVersion: '1.0.3',
    minimumVersion: '1.0.0',
    downloadUrl: 'https://files.supabase.co/app.apk',
    releaseNotes: 'Bug fixes',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  audience: { activeCaptains: 12, captainsWithTokens: 9, deviceTokens: 11 },
  lastBroadcast: null,
  broadcasts: [],
  cooldown: { cooldownMinutes: 10, secondsRemaining: 0 },
}

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <AppUpdatePage />
    </QueryClientProvider>,
  )
}

describe('AppUpdatePage', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    localStorage.clear()
    fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (!init?.method) return ok(overview)
      if (init.method === 'POST') {
        return ok({ broadcast: { id: 'b1', successCount: 9, failureCount: 2 } })
      }
      return ok({ ...overview.settings })
    })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('asks for confirmation before raising the forced minimum version', async () => {
    renderPage()
    const minimum = await waitFor(() => {
      const input = screen.getByLabelText('Minimum forced version') as HTMLInputElement
      expect(input.value).toBe('1.0.0')
      return input
    })

    fireEvent.change(minimum, { target: { value: '1.0.2' } })
    fireEvent.click(screen.getByRole('button', { name: /Save settings/ }))

    expect(await screen.findByText('Raise the minimum version?')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Yes, force the update' }))

    await waitFor(() => {
      const patch = fetchMock.mock.calls.find(
        (call) => (call[1] as RequestInit | undefined)?.method === 'PATCH',
      )
      expect(patch).toBeTruthy()
      expect(JSON.parse((patch![1] as RequestInit).body as string)).toMatchObject({
        latestVersion: '1.0.3',
        minimumVersion: '1.0.2',
      })
    })
  })

  it('shows the audience count in the broadcast confirmation', async () => {
    renderPage()
    await waitFor(() => {
      expect((screen.getByLabelText('Latest version') as HTMLInputElement).value).toBe('1.0.3')
    })

    fireEvent.click(screen.getByRole('button', { name: /Send update notification/ }))

    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('12 active captain')
    expect(dialog.textContent).toContain('11 device')

    fireEvent.click(screen.getByRole('button', { name: 'Send to captains' }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/admin/app-update/broadcast'),
        expect.objectContaining({ method: 'POST' }),
      )
    })
  })
})
