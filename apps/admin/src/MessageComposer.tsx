import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Send, X } from 'lucide-react'
import { ApiError, api } from './api-client'
import { adminErrorText } from './admin-access'
import {
  MESSAGE_BODY_MAX,
  MESSAGE_SUBJECT_MAX,
  SUPPORT_CATEGORY_OPTIONS,
  defaultMessageCategory,
  defaultMessageSubject,
  validateMessageDraft,
  type MessageDraft,
} from './messaging'
import type { SupportCategory } from './support-view'

export type MessageTarget = {
  userId: string
  name: string
  orderId?: string | null
  orderReference?: string | null
}

type AdminTicketResult = { id: string; status: string; reused: boolean }

/**
 * Admin-side composer for opening a support conversation on behalf of a client
 * or captain. The same component is used from orders (with orderId), captain
 * details and the clients directory (without orderId).
 */
export default function MessageComposer({
  target,
  onClose,
}: {
  target: MessageTarget
  onClose: () => void
}) {
  const cache = useQueryClient()
  const hasOrder = Boolean(target.orderId)
  const [subject, setSubject] = useState(() => defaultMessageSubject(target.orderReference))
  const [body, setBody] = useState('')
  const [category, setCategory] = useState<SupportCategory>(() =>
    defaultMessageCategory(hasOrder),
  )
  const [error, setError] = useState('')
  const [result, setResult] = useState<AdminTicketResult | null>(null)

  const draft: MessageDraft = { subject, message: body, category }
  const draftErrors = validateMessageDraft(draft)
  const invalid = Boolean(draftErrors.subject || draftErrors.message)

  const send = useMutation({
    mutationFn: () =>
      api<AdminTicketResult>('/admin/support/tickets', {
        method: 'POST',
        body: JSON.stringify({
          userId: target.userId,
          ...(target.orderId ? { orderId: target.orderId } : {}),
          subject: subject.trim(),
          message: body.trim(),
          category,
        }),
      }),
    onSuccess: (ticket) => {
      setError('')
      setResult(ticket)
      void cache.invalidateQueries({ queryKey: ['support'] })
      void cache.invalidateQueries({ queryKey: ['support-ticket'] })
      void cache.invalidateQueries({ queryKey: ['admin-notifications'] })
      if (target.orderId) {
        void cache.invalidateQueries({ queryKey: ['order-tickets', target.orderId] })
      }
      void cache.invalidateQueries({ queryKey: ['user-tickets', target.userId] })
    },
    onError: (err: unknown) => {
      setError(
        err instanceof ApiError
          ? adminErrorText(err.code, err.status)
          : 'تعذر إرسال الرسالة. حاول مرة أخرى.',
      )
    },
  })

  return (
    <div className="modal-scrim" role="dialog" aria-modal="true" aria-label="إرسال رسالة">
      <div className="modal-card modal-card-wide message-composer" dir="rtl">
        <div className="panel-heading">
          <div>
            <div className="panel-kicker">مراسلة</div>
            <h2>إرسال رسالة إلى {target.name}</h2>
          </div>
          <button className="icon-button" aria-label="إغلاق" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {result ? (
          <div className="message-result">
            <strong className="message-result-title" role="status">
              {result.reused ? 'أُضيفت الرسالة إلى تذكرة قائمة' : 'تم الإرسال'}
            </strong>
            <Link className="button button-primary" to={`/support?ticket=${result.id}`} onClick={onClose}>
              فتح التذكرة
            </Link>
          </div>
        ) : (
          <>
            <p className="settings-copy">
              ستصل الرسالة إلى {target.name} كتذكرة دعم خاصة، ويمكن متابعة الرد من صفحة الدعم.
            </p>
            {error && (
              <div className="error-banner" role="alert">
                <span>{error}</span>
              </div>
            )}

            <label className="message-field">
              <span>الموضوع</span>
              <input
                className="reason-input"
                type="text"
                maxLength={MESSAGE_SUBJECT_MAX}
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
                aria-label="موضوع الرسالة"
              />
              <small className="message-counter">
                {subject.length}/{MESSAGE_SUBJECT_MAX}
              </small>
              {subject.length > 0 && draftErrors.subject && (
                <em className="message-error">{draftErrors.subject}</em>
              )}
            </label>

            <label className="message-field">
              <span>التصنيف</span>
              <select
                className="reason-input"
                value={category}
                onChange={(event) => setCategory(event.target.value as SupportCategory)}
                aria-label="تصنيف الرسالة"
              >
                {SUPPORT_CATEGORY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="message-field">
              <span>الرسالة</span>
              <textarea
                className="reason-input"
                rows={5}
                maxLength={MESSAGE_BODY_MAX}
                value={body}
                onChange={(event) => setBody(event.target.value)}
                aria-label="نص الرسالة"
              />
              <small className="message-counter">
                {body.length}/{MESSAGE_BODY_MAX}
              </small>
              {body.length > MESSAGE_BODY_MAX && (
                <em className="message-error">{draftErrors.message}</em>
              )}
            </label>

            <div className="modal-actions">
              <button className="button button-outline" onClick={onClose}>
                إلغاء
              </button>
              <button
                className="button button-primary"
                disabled={invalid || send.isPending}
                onClick={() => send.mutate()}
              >
                <Send size={14} /> {send.isPending ? 'جارٍ الإرسال…' : 'إرسال'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
