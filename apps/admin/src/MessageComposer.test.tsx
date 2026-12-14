import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import MessageComposer, { type MessageTarget } from './MessageComposer'
import { ADMIN_ERROR_MESSAGES } from './admin-access'

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })

const orderTarget: MessageTarget = {
  userId: 'client-1',
  name: 'Client One',
  orderId: 'order-1',
  orderReference: 'ORD-1001',
}

function renderComposer(
  response: unknown,
  target: MessageTarget = orderTarget,
  onClose = vi.fn(),
) {
  localStorage.setItem('wasalny-admin-token', 'test-token')
  const fetchMock = vi.fn(async () => response as never)
  vi.stubGlobal('fetch', fetchMock)
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const result = render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <MessageComposer target={target} onClose={onClose} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { ...result, fetchMock, onClose }
}

const postCalls = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls.filter(
    (call) => (call[1] as RequestInit | undefined)?.method === 'POST',
  )

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe('MessageComposer', () => {
  it('defaults the subject/category for an order and blocks invalid drafts', () => {
    renderComposer(ok({ id: 't1', status: 'ANSWERED', reused: false }))

    const subject = screen.getByLabelText('موضوع الرسالة') as HTMLInputElement
    const message = screen.getByLabelText('نص الرسالة') as HTMLTextAreaElement
    const category = screen.getByLabelText('تصنيف الرسالة') as HTMLSelectElement
    const submit = screen.getByRole('button', { name: /إرسال/ }) as HTMLButtonElement

    expect(subject.value).toBe('بخصوص الطلب ORD-1001')
    expect(category.value).toBe('TRIP')
    expect(subject.maxLength).toBe(120)
    expect(message.maxLength).toBe(2000)
    expect(screen.getByText('0/2000')).toBeTruthy()
    expect(submit.disabled).toBe(true)

    fireEvent.change(subject, { target: { value: 'ab' } })
    expect(submit.disabled).toBe(true)
    fireEvent.change(subject, { target: { value: 'موضوع' } })
    expect(submit.disabled).toBe(true)
    fireEvent.change(message, { target: { value: 'مرحباً' } })
    expect(screen.getByText('6/2000')).toBeTruthy()
    expect(submit.disabled).toBe(false)
  })

  it('posts the trimmed draft with the order id and category', async () => {
    const { fetchMock } = renderComposer(ok({ id: 't1', status: 'ANSWERED', reused: false }))

    fireEvent.change(screen.getByLabelText('نص الرسالة'), {
      target: { value: '  تم تأكيد موعد الاستلام.  ' },
    })
    fireEvent.click(screen.getByRole('button', { name: /إرسال/ }))

    await waitFor(() => {
      const call = postCalls(fetchMock)[0]
      expect(call).toBeTruthy()
      expect(String(call[0])).toContain('/admin/support/tickets')
      expect(JSON.parse((call[1] as RequestInit).body as string)).toEqual({
        userId: 'client-1',
        orderId: 'order-1',
        subject: 'بخصوص الطلب ORD-1001',
        message: 'تم تأكيد موعد الاستلام.',
        category: 'TRIP',
      })
    })
  })

  it('shows the sent confirmation with a ticket link', async () => {
    renderComposer(ok({ id: 't-new', status: 'ANSWERED', reused: false }))

    fireEvent.change(screen.getByLabelText('نص الرسالة'), { target: { value: 'مرحباً' } })
    fireEvent.click(screen.getByRole('button', { name: /إرسال/ }))

    expect(await screen.findByText('تم الإرسال')).toBeTruthy()
    const link = screen.getByRole('link', { name: 'فتح التذكرة' }) as HTMLAnchorElement
    expect(link.getAttribute('href')).toBe('/support?ticket=t-new')
  })

  it('explains that the message joined an existing ticket', async () => {
    renderComposer(ok({ id: 't-open', status: 'ANSWERED', reused: true }))

    fireEvent.change(screen.getByLabelText('نص الرسالة'), { target: { value: 'تحديث' } })
    fireEvent.click(screen.getByRole('button', { name: /إرسال/ }))

    expect(await screen.findByText('أُضيفت الرسالة إلى تذكرة قائمة')).toBeTruthy()
  })

  it('sends a general message without an order id and defaults to OTHER', async () => {
    const { fetchMock } = renderComposer(
      ok({ id: 't2', status: 'ANSWERED', reused: false }),
      { userId: 'captain-1', name: 'Captain One' },
    )

    const subject = screen.getByLabelText('موضوع الرسالة') as HTMLInputElement
    const category = screen.getByLabelText('تصنيف الرسالة') as HTMLSelectElement
    expect(subject.value).toBe('')
    expect(category.value).toBe('OTHER')

    fireEvent.change(subject, { target: { value: 'تنبيه الحساب' } })
    fireEvent.change(screen.getByLabelText('نص الرسالة'), { target: { value: 'يرجى مراجعة حسابك.' } })
    fireEvent.click(screen.getByRole('button', { name: /إرسال/ }))

    await waitFor(() => {
      const body = JSON.parse(
        (postCalls(fetchMock)[0][1] as RequestInit).body as string,
      ) as Record<string, unknown>
      expect(body).toEqual({
        userId: 'captain-1',
        subject: 'تنبيه الحساب',
        message: 'يرجى مراجعة حسابك.',
        category: 'OTHER',
      })
      expect('orderId' in body).toBe(false)
    })
  })

  it('maps a rate-limit response to the Arabic message', async () => {
    const { fetchMock } = renderComposer({
      ok: false,
      status: 429,
      json: async () => ({ code: 'THROTTLED', message: 'Too Many Requests' }),
    })

    fireEvent.change(screen.getByLabelText('نص الرسالة'), { target: { value: 'مرحباً' } })
    fireEvent.click(screen.getByRole('button', { name: /إرسال/ }))

    expect(await screen.findByText(ADMIN_ERROR_MESSAGES.RATE_LIMITED)).toBeTruthy()
    expect(postCalls(fetchMock).length).toBe(1)
  })
})
