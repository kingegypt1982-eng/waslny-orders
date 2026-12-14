import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { Frame } from './Dashboard'
import { renderWithAccess } from './test-access'

const originalScrollIntoView = (
  Element.prototype as unknown as { scrollIntoView?: Element['scrollIntoView'] }
).scrollIntoView

beforeEach(() => {
  ;(
    Element.prototype as unknown as { scrollIntoView: Element['scrollIntoView'] }
  ).scrollIntoView = vi.fn()
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllGlobals()
  const prototype = Element.prototype as unknown as {
    scrollIntoView?: Element['scrollIntoView']
  }
  if (originalScrollIntoView) {
    prototype.scrollIntoView = originalScrollIntoView
  } else {
    delete prototype.scrollIntoView
  }
})

function renderFrame(path: string) {
  return renderWithAccess(
    <Routes>
      <Route element={<Frame />}>
        <Route path="*" element={<div>page content</div>} />
      </Route>
    </Routes>,
    {
      path,
      isOwner: true,
      handler: (url) =>
        url.includes('/admin/dashboard')
          ? { openOrders: 0, pendingCaptains: 0 }
          : { items: [], unreadCount: 0, nextCursor: null },
    },
  )
}

describe('admin shell sidebar scrolling', () => {
  it('renders a dedicated scroll container and reveals the active route', async () => {
    const scrollIntoView = Element.prototype.scrollIntoView as unknown as ReturnType<
      typeof vi.fn
    >
    renderFrame('/audit-log')

    const active = await screen.findByRole('link', { name: 'Audit log' })
    expect(active.className).toContain('active')

    const scrollArea = document.querySelector('.sidebar-scroll')
    expect(scrollArea).not.toBeNull()
    expect(scrollArea?.contains(active)).toBe(true)

    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled())
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
    expect(scrollIntoView.mock.contexts).toContain(active)
  })

  it('reveals a nav link when it receives keyboard focus', async () => {
    const scrollIntoView = Element.prototype.scrollIntoView as unknown as ReturnType<
      typeof vi.fn
    >
    renderFrame('/')

    const pricing = await screen.findByRole('link', { name: 'Pricing' })
    scrollIntoView.mockClear()

    fireEvent.focusIn(pricing)

    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled())
    expect(scrollIntoView).toHaveBeenLastCalledWith({ block: 'nearest' })
    expect(scrollIntoView.mock.contexts).toContain(pricing)
  })

  it('keeps both menu captions and owner-only links visible', async () => {
    renderFrame('/')

    expect(await screen.findByText('WORKSPACE')).toBeTruthy()
    expect(screen.getByText('MANAGE')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Pricing' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Settings' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Team' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Audit log' })).toBeTruthy()
  })
})
