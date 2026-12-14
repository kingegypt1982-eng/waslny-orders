import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { CaptainReviewPage, CaptainsPage } from './Dashboard'
import { renderWithAccess } from './test-access'

const baseCaptain = {
  id: 'profile-1',
  status: 'PENDING',
  vehicleType: 'Motorbike',
  vehiclePlate: 'ABC 123',
  createdAt: '2026-12-01T00:00:00.000Z',
  nationalIdDocument: 'captains/u1/identity/a.jpg',
  nationalIdBackDocument: 'captains/u1/identity-back/a.jpg',
  licenseDocument: 'captains/u1/license/a.jpg',
  licenseBackDocument: 'captains/u1/license-back/a.jpg',
  vehicleDocument: 'captains/u1/vehicle/a.jpg',
  vehicleBackDocument: 'captains/u1/vehicle-back/a.jpg',
  vehiclePhotoDocument: 'captains/u1/vehicle-photo/a.jpg',
  profilePhotoDocument: 'captains/u1/profile-photo/a.jpg',
  nationalIdLast4: '1234',
  user: { id: 'u1', name: 'Captain One', email: 'cap@example.com', phone: '0100', wallet: { balance: 10 } },
}

const allDocumentTypes = [
  'identity', 'identity-back', 'license', 'license-back',
  'vehicle', 'vehicle-back', 'vehicle-photo', 'profile-photo',
]

const uploadedStates = Object.fromEntries(allDocumentTypes.map((type) => [type, 'uploaded']))

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })

function renderReview(captain: Record<string, unknown>) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).endsWith('/admin/captains/u1') && !init?.method) return ok(captain)
    if (String(url).includes('/request-reupload')) return ok({ documentReviews: {} })
    if (String(url).includes('/accept')) return ok({ documentReviews: {} })
    return ok({})
  })
  vi.stubGlobal('fetch', fetchMock)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/captains/u1']}>
        <Routes>
          <Route path="/captains/:userId" element={<CaptainReviewPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return fetchMock
}

beforeEach(() => {
  localStorage.setItem('wasalny-admin-token', 'test-token')
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe('CaptainReviewPage documents', () => {
  it('shows document badges, reasons and disables approval until every document is verified', async () => {
    renderReview({
      ...baseCaptain,
      documentStates: {
        ...uploadedStates,
        identity: 'missing',
        'profile-photo': 'unknown',
      },
      documentReviews: {
        license: { status: 'REQUESTED', reason: 'License image is blurry', requestedAt: '2026-12-10T00:00:00Z', requestedBy: 'admin-1' },
        vehicle: { status: 'SUBMITTED', reason: null, requestedAt: '2026-12-09T00:00:00Z', requestedBy: 'admin-1', submittedAt: '2026-12-10T00:00:00Z' },
        'identity-back': { status: 'APPROVED', reason: null, requestedAt: '2026-12-08T00:00:00Z', requestedBy: 'admin-1', submittedAt: null },
      },
    })

    expect(await screen.findByRole('heading', { name: 'Captain One' })).toBeTruthy()
    expect(screen.getAllByText('Missing').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Unknown').length).toBeGreaterThan(0)
    expect(screen.getByText('Re-upload requested')).toBeTruthy()
    expect(screen.getByText('Re-uploaded')).toBeTruthy()
    expect(screen.getByText('Accepted')).toBeTruthy()
    expect(screen.getByText('License image is blurry')).toBeTruthy()

    const approve = screen.getByRole('button', { name: 'Approve' }) as HTMLButtonElement
    expect(approve.disabled).toBe(true)
    expect(screen.getByRole('status').textContent).toContain('National ID (front)')
    expect(screen.getByRole('status').textContent).toContain('Profile photo')
  })

  it('requires a trimmed reason before sending a re-upload request', async () => {
    const fetchMock = renderReview({
      ...baseCaptain,
      documentStates: uploadedStates,
      documentReviews: {},
    })
    await screen.findByRole('heading', { name: 'Captain One' })

    fireEvent.click(screen.getByRole('button', { name: 'Request re-upload Driving license (front)' }))
    const dialog = await screen.findByRole('dialog')
    const submit = within(dialog).getByRole('button', { name: 'Request re-upload' }) as HTMLButtonElement
    expect(submit.disabled).toBe(true)

    fireEvent.change(within(dialog).getByLabelText('Re-upload reason'), {
      target: { value: '  license image is blurry  ' },
    })
    expect(submit.disabled).toBe(false)
    fireEvent.click(submit)

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([url]) => String(url).includes('/documents/license/request-reupload'))
      expect(call).toBeTruthy()
      expect(JSON.parse((call![1] as RequestInit).body as string)).toEqual({
        reason: 'license image is blurry',
      })
    })
  })

  it('accepts a re-uploaded document', async () => {
    const fetchMock = renderReview({
      ...baseCaptain,
      documentStates: uploadedStates,
      documentReviews: {
        vehicle: { status: 'SUBMITTED', reason: null, requestedAt: '2026-12-09T00:00:00Z', requestedBy: 'admin-1', submittedAt: '2026-12-10T00:00:00Z' },
      },
    })
    await screen.findByRole('heading', { name: 'Captain One' })

    fireEvent.click(screen.getByRole('button', { name: 'Accept document Vehicle registration (front)' }))

    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/documents/vehicle/accept'))).toBe(true)
    })
  })

  it('enables approval when every required document is uploaded', async () => {
    renderReview({
      ...baseCaptain,
      documentStates: uploadedStates,
      documentReviews: {},
    })
    await screen.findByRole('heading', { name: 'Captain One' })

    const approve = screen.getByRole('button', { name: 'Approve' }) as HTMLButtonElement
    expect(approve.disabled).toBe(false)
    expect(screen.queryByRole('status')).toBeNull()
  })
})

describe('CaptainsPage document badge', () => {
  it('marks captains who re-uploaded a requested document', async () => {
    const fetchMock = vi.fn(async () => ok([
      { ...baseCaptain, hasSubmittedDocuments: true },
    ]))
    vi.stubGlobal('fetch', fetchMock)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <CaptainsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByText('Document re-uploaded')).toBeTruthy()
  })
})

describe('CaptainReviewPage support panel', () => {
  const activeCaptain = {
    ...baseCaptain,
    status: 'ACTIVE',
    documentStates: uploadedStates,
    documentReviews: {},
  }

  const ticket = {
    id: 't-captain',
    subject: 'Payout question',
    category: 'WALLET',
    status: 'OPEN',
    orderId: null,
    lastActivityAt: '2026-12-14T08:00:00.000Z',
    createdAt: '2026-12-13T08:00:00.000Z',
    initiatedByAdmin: false,
    user: { id: 'u1', name: 'Captain One', email: 'cap@example.com', role: 'CAPTAIN' },
    order: null,
    messages: [],
    _count: { messages: 1 },
  }

  const handler = (url: string) => {
    if (url.endsWith('/admin/captains/u1')) return activeCaptain
    if (url.includes('/admin/support/tickets?')) return { items: [ticket], nextCursor: null }
    return { items: [], nextCursor: null }
  }

  function renderCaptain(sections: Array<{ section: 'CAPTAINS' | 'SUPPORT'; level: 'VIEW' | 'EDIT' }>) {
    return renderWithAccess(
      <Routes>
        <Route path="/captains/:userId" element={<CaptainReviewPage />} />
      </Routes>,
      { path: '/captains/u1', sections, handler },
    )
  }

  it('lets SUPPORT/EDIT message the captain and lists latest tickets', async () => {
    const { fetchMock } = renderCaptain([
      { section: 'CAPTAINS', level: 'VIEW' },
      { section: 'SUPPORT', level: 'EDIT' },
    ])

    expect(await screen.findByRole('heading', { name: 'Captain One' })).toBeTruthy()
    expect(screen.getByText('آخر التذاكر')).toBeTruthy()
    expect(screen.getByRole('button', { name: /إرسال رسالة/ })).toBeTruthy()
    expect(await screen.findByText('Payout question')).toBeTruthy()
    const link = screen.getByRole('link', { name: 'فتح التذكرة' }) as HTMLAnchorElement
    expect(link.getAttribute('href')).toBe('/support?ticket=t-captain')

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            String(url).includes('/admin/support/tickets?') &&
            String(url).includes('userId=u1') &&
            !(init as RequestInit | undefined)?.method,
        ),
      ).toBe(true),
    )
  })

  it('does not show support actions to CAPTAINS-only admins', async () => {
    renderCaptain([{ section: 'CAPTAINS', level: 'VIEW' }])

    expect(await screen.findByRole('heading', { name: 'Captain One' })).toBeTruthy()
    expect(screen.queryByText('آخر التذاكر')).toBeNull()
    expect(screen.queryByRole('button', { name: /إرسال رسالة/ })).toBeNull()
  })
})
