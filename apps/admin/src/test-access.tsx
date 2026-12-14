import type { ReactNode } from 'react'
import { render } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { AdminAccessProvider, type AdminMe } from './useAdminAccess'
import type { AdminSectionGrant } from './admin-access'

export const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })

const error = (status: number, body: unknown) => ({
  ok: false,
  status,
  json: async () => body,
})

export function accessMe(
  sections: AdminSectionGrant[] = [],
  isOwner = false,
): AdminMe {
  return { role: 'ADMIN', isOwner, implicitOwner: false, disabled: false, sections }
}

type Handler = (url: string, init?: RequestInit) => unknown

/**
 * Renders a page behind the real AdminAccessProvider so permission-driven
 * visibility is exercised through /admin/me exactly like the shell does.
 */
export function renderWithAccess(
  ui: ReactNode,
  options: {
    sections?: AdminSectionGrant[]
    isOwner?: boolean
    path?: string
    handler?: Handler
  } = {},
) {
  localStorage.setItem('wasalny-admin-token', 'test-token')
  const me = accessMe(options.sections, options.isOwner)
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const href = String(url)
    if (href.endsWith('/admin/me') && !init?.method) return ok(me)
    const result = options.handler?.(href, init)
    if (result && typeof result === 'object' && 'ok' in result) {
      return result
    }
    return ok(result ?? { items: [], nextCursor: null })
  })
  vi.stubGlobal('fetch', fetchMock)

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const result = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[options.path ?? '/']}>
        <AdminAccessProvider>{ui}</AdminAccessProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { ...result, fetchMock, fail: error }
}
