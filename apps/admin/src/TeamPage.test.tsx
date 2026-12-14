import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import TeamPage from './TeamPage'
import { AdminAccessProvider } from './useAdminAccess'

const owner = {
  userId: 'u-owner',
  name: 'Mona Owner',
  email: 'mona@example.com',
  isOwner: true,
  implicitOwner: false,
  disabled: false,
  disabledAt: null,
  suspended: false,
  sections: [],
  lastActivityAt: '2026-12-01T10:00:00.000Z',
  createdAt: '2026-01-01T10:00:00.000Z',
}

const scoped = {
  ...owner,
  userId: 'u-scoped',
  name: 'Omar Scoped',
  email: 'omar@example.com',
  isOwner: false,
  sections: [{ section: 'SUPPORT', level: 'VIEW' }],
}

const ok = (body: unknown, status = 200) => ({ ok: true, status, json: async () => body })

let nonOwner = false

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <TeamPage />
    </QueryClientProvider>,
  )
}

function renderAsNonOwner() {
  nonOwner = true
  localStorage.setItem('wasalny-admin-token', 'test-token')
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <AdminAccessProvider>
        <TeamPage />
      </AdminAccessProvider>
    </QueryClientProvider>,
  )
}

describe('TeamPage', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    nonOwner = false
    fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes('/admin/me')) {
        return ok({
          role: 'ADMIN',
          isOwner: !nonOwner,
          implicitOwner: false,
          disabled: false,
          sections: nonOwner ? [{ section: 'SUPPORT', level: 'EDIT' }] : [],
        })
      }
      if (String(url).includes('/admin/admins') && init?.method === 'POST') {
        return ok({ ...scoped, userId: 'u-new', name: 'New Admin', email: 'new@example.com' }, 201)
      }
      if (String(url).includes('/reset-password')) {
        return ok({ userId: 'u-scoped', reset: true }, 201)
      }
      return ok({ items: [owner, scoped] })
    })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    localStorage.removeItem('wasalny-admin-token')
  })

  it('lists owners and scoped admins with their section grants', async () => {
    renderPage()
    await screen.findByText('Mona Owner')
    expect(screen.getByText('omar@example.com')).toBeTruthy()
    expect(screen.getByText('Owner')).toBeTruthy()
    expect(screen.getByText(/الدعم/)).toBeTruthy()
  })

  it('creates an administrator with the selected section grants', async () => {
    renderPage()
    await screen.findByText('Mona Owner')
    fireEvent.click(screen.getByRole('button', { name: /Add administrator/i }))

    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'New Admin' } })
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'new@example.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'a-very-long-password' } })
    fireEvent.change(screen.getByLabelText('العمليات access level'), { target: { value: 'EDIT' } })

    fireEvent.click(screen.getByRole('button', { name: /Create administrator/i }))

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')
      expect(post).toBeTruthy()
      const body = JSON.parse(String(post?.[1]?.body))
      expect(body).toMatchObject({
        name: 'New Admin',
        email: 'new@example.com',
        password: 'a-very-long-password',
        sections: [{ section: 'OPERATIONS', level: 'EDIT' }],
      })
    })
  })

  it('resets an administrator password without echoing it back', async () => {
    renderPage()
    await screen.findByText('Omar Scoped')
    fireEvent.click(screen.getAllByRole('button', { name: /Reset password/i })[1])
    fireEvent.change(screen.getByLabelText('New password'), {
      target: { value: 'another-long-password' },
    })
    const resetButtons = screen.getAllByRole('button', { name: /^Reset password$/i })
    fireEvent.click(resetButtons[resetButtons.length - 1])

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(([url]) => String(url).includes('/reset-password'))
      expect(post).toBeTruthy()
      expect(JSON.parse(String(post?.[1]?.body))).toEqual({
        password: 'another-long-password',
      })
    })
  })

  it('requires an explicit confirmation before granting owner access', async () => {
    renderPage()
    await screen.findByText('Omar Scoped')
    fireEvent.click(screen.getAllByRole('button', { name: /Edit access/i })[1])

    fireEvent.click(screen.getByLabelText(/Owner — full access/i))
    const save = screen.getByRole('button', { name: /Save access/i })
    expect((save as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByLabelText(/أؤكد منح هذا الحساب/)).toBeTruthy()

    fireEvent.click(screen.getByLabelText(/أؤكد منح هذا الحساب/))
    expect((save as HTMLButtonElement).disabled).toBe(false)

    fireEvent.click(save)
    await waitFor(() => {
      const patch = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH')
      expect(patch).toBeTruthy()
      expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({ isOwner: true })
    })
  })

  it('hides management controls from administrators who are not owners', async () => {
    renderAsNonOwner()
    await screen.findByText('Mona Owner')

    expect(screen.queryByRole('button', { name: /Add administrator/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Edit access/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Reset password/i })).toBeNull()
    expect(screen.getAllByText('Owner only').length).toBeGreaterThan(0)
  })
})
