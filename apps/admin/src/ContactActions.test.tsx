import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import ContactActions from './ContactActions'
import { renderWithAccess } from './test-access'
import type { AdminSectionGrant } from './admin-access'

const target = {
  userId: 'client-1',
  name: 'Client One',
  phone: '01012345678',
  orderId: 'order-1',
  orderReference: 'ORD-1001',
}

function renderActions(
  sections: AdminSectionGrant[] = [],
  isOwner = false,
) {
  return renderWithAccess(
    <>
      <ContactActions target={target} />
      <span>ready</span>
    </>,
    { sections, isOwner },
  )
}

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe('ContactActions permissions', () => {
  it('shows message, call and WhatsApp to the owner', async () => {
    renderActions([], true)
    await screen.findByText('ready')

    expect(screen.getByRole('button', { name: /مراسلة/ })).toBeTruthy()
    const call = screen.getByRole('link', { name: /اتصال/ }) as HTMLAnchorElement
    const whatsapp = screen.getByRole('link', { name: /واتساب/ }) as HTMLAnchorElement
    expect(call.getAttribute('href')).toBe('tel:01012345678')
    expect(whatsapp.getAttribute('href')).toBe('https://wa.me/201012345678')
  })

  it('shows all actions to SUPPORT with EDIT', async () => {
    renderActions([{ section: 'SUPPORT', level: 'EDIT' }])
    await screen.findByText('ready')

    expect(screen.getByRole('button', { name: /مراسلة/ })).toBeTruthy()
    expect(screen.getByRole('link', { name: /اتصال/ })).toBeTruthy()
    expect(screen.getByRole('link', { name: /واتساب/ })).toBeTruthy()
  })

  it('hides only messaging from SUPPORT with VIEW', async () => {
    renderActions([{ section: 'SUPPORT', level: 'VIEW' }])
    await screen.findByText('ready')

    expect(screen.queryByRole('button', { name: /مراسلة/ })).toBeNull()
    expect(screen.getByRole('link', { name: /اتصال/ })).toBeTruthy()
    expect(screen.getByRole('link', { name: /واتساب/ })).toBeTruthy()
  })

  it('allows call and WhatsApp for OPERATIONS without messaging', async () => {
    renderActions([{ section: 'OPERATIONS', level: 'EDIT' }])
    await screen.findByText('ready')

    expect(screen.queryByRole('button', { name: /مراسلة/ })).toBeNull()
    expect(screen.getByRole('link', { name: /اتصال/ })).toBeTruthy()
    expect(screen.getByRole('link', { name: /واتساب/ })).toBeTruthy()
  })

  it('shows no contact actions to CAPTAINS-only admins', async () => {
    renderActions([{ section: 'CAPTAINS', level: 'EDIT' }])
    await screen.findByText('ready')

    expect(screen.queryByRole('button', { name: /مراسلة/ })).toBeNull()
    expect(screen.queryByRole('link', { name: /اتصال/ })).toBeNull()
    expect(screen.queryByText('واتساب')).toBeNull()
  })

  it('opens the composer with the custom label from detail pages', async () => {
    renderWithAccess(
      <>
        <ContactActions target={target} messageLabel="إرسال رسالة" />
        <span>ready</span>
      </>,
      { sections: [{ section: 'SUPPORT', level: 'EDIT' }] },
    )
    await screen.findByText('ready')

    fireEvent.click(screen.getByRole('button', { name: /إرسال رسالة/ }))
    expect(await screen.findByRole('dialog', { name: 'إرسال رسالة' })).toBeTruthy()
  })
})
