import type { SupportCategory } from './support-view'

/**
 * Normalizes an Egyptian mobile number to the international form used by
 * WhatsApp (`wa.me`). Accepted inputs include local `01x…`, `+201x…`, `201x…`
 * and `00201x…`. Anything else (landlines, foreign numbers, incomplete input)
 * returns null so the UI hides the WhatsApp action instead of sending the user
 * to a broken link.
 */
export function normalizeEgyptianPhone(input?: string | null): string | null {
  const digits = (input ?? '').replace(/\D/g, '')
  if (!digits) return null

  const country = digits.startsWith('00') ? digits.slice(2) : digits
  if (country.startsWith('20')) {
    return /^201\d{9}$/.test(country) ? country : null
  }
  if (/^01\d{9}$/.test(digits)) return `20${digits.slice(1)}`
  if (/^1\d{9}$/.test(digits)) return `20${digits}`
  return null
}

/** `https://wa.me/...` link for a valid Egyptian mobile number. */
export function whatsappLink(input?: string | null): string | null {
  const normalized = normalizeEgyptianPhone(input)
  return normalized ? `https://wa.me/${normalized}` : null
}

export const SUPPORT_CATEGORY_OPTIONS: ReadonlyArray<{
  value: SupportCategory
  label: string
}> = [
  { value: 'ACCOUNT', label: 'الحساب' },
  { value: 'PAYMENT', label: 'الدفع' },
  { value: 'TRIP', label: 'الرحلة' },
  { value: 'WALLET', label: 'المحفظة' },
  { value: 'SUGGESTION', label: 'اقتراح' },
  { value: 'OTHER', label: 'أخرى' },
]

export const MESSAGE_SUBJECT_MIN = 3
export const MESSAGE_SUBJECT_MAX = 120
export const MESSAGE_BODY_MIN = 1
export const MESSAGE_BODY_MAX = 2000

export type MessageDraft = {
  subject: string
  message: string
  category: SupportCategory
}

export type MessageDraftErrors = {
  subject?: string
  message?: string
}

/** Client-side mirror of AdminCreateSupportTicketDto, applied to trimmed text. */
export function validateMessageDraft(draft: MessageDraft): MessageDraftErrors {
  const errors: MessageDraftErrors = {}
  const subject = draft.subject.trim()
  const message = draft.message.trim()
  if (subject.length < MESSAGE_SUBJECT_MIN || subject.length > MESSAGE_SUBJECT_MAX) {
    errors.subject = `الموضوع يجب أن يكون بين ${MESSAGE_SUBJECT_MIN} و${MESSAGE_SUBJECT_MAX} حرفاً.`
  }
  if (message.length < MESSAGE_BODY_MIN || message.length > MESSAGE_BODY_MAX) {
    errors.message = `الرسالة يجب أن تكون بين ${MESSAGE_BODY_MIN} و${MESSAGE_BODY_MAX} حرفاً.`
  }
  return errors
}

export function defaultMessageCategory(hasOrder: boolean): SupportCategory {
  return hasOrder ? 'TRIP' : 'OTHER'
}

export function defaultMessageSubject(orderReference?: string | null): string {
  const reference = orderReference?.trim()
  return reference ? `بخصوص الطلب ${reference}` : ''
}
