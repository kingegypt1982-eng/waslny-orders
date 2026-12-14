export type SupportStatus = 'OPEN' | 'ANSWERED' | 'CLOSED'
export type SupportCategory =
  | 'ACCOUNT'
  | 'PAYMENT'
  | 'TRIP'
  | 'WALLET'
  | 'SUGGESTION'
  | 'OTHER'

export type SupportMessage = {
  id: string
  body: string
  isAdmin: boolean
  createdAt: string
  sender?: { id: string; name: string; role: string } | null
}

export type SupportRow = {
  id: string
  subject: string
  category: SupportCategory
  status: SupportStatus
  orderId: string | null
  lastActivityAt: string
  createdAt: string
  /** True when an admin opened the conversation instead of the user. */
  initiatedByAdmin?: boolean
  /** Raw marker returned by the admin detail endpoint. */
  createdByAdminId?: string | null
  user?: { id: string; name: string; email: string; role: string } | null
  order?: { id: string; reference: string; status: string } | null
  messages?: Array<Pick<SupportMessage, 'body' | 'isAdmin' | 'createdAt'>>
  _count?: { messages: number }
}

export type SupportDetail = Omit<SupportRow, 'messages'> & {
  messages: SupportMessage[]
}

export const SUPPORT_FILTERS = ['ALL', 'OPEN', 'ANSWERED', 'CLOSED'] as const
export type SupportFilter = (typeof SUPPORT_FILTERS)[number]

export function buildSupportPath(
  status: SupportFilter,
  search = '',
  limit = 100,
): string {
  const query = new URLSearchParams({ limit: String(limit) })
  if (status !== 'ALL') query.set('status', status)
  const trimmed = search.trim()
  if (trimmed) query.set('search', trimmed)
  return `/admin/support/tickets?${query.toString()}`
}

export function supportStatusLabel(status: string): string {
  switch (status) {
    case 'OPEN':
      return 'Open'
    case 'ANSWERED':
      return 'Answered'
    case 'CLOSED':
      return 'Closed'
    default:
      return status
  }
}

export function supportCategoryLabel(category: string): string {
  switch (category) {
    case 'ACCOUNT':
      return 'Account'
    case 'PAYMENT':
      return 'Payment'
    case 'TRIP':
      return 'Trip'
    case 'WALLET':
      return 'Wallet'
    case 'SUGGESTION':
      return 'Suggestion'
    case 'OTHER':
      return 'Other'
    default:
      return category
  }
}

export function supportRoleLabel(role?: string | null): string {
  switch (role) {
    case 'CLIENT':
      return 'عميل'
    case 'CAPTAIN':
      return 'كابتن'
    case 'ADMIN':
      return 'إدارة'
    default:
      return role ?? '—'
  }
}

export function supportTime(iso: string, now = Date.now()): string {
  const value = new Date(iso).getTime()
  if (Number.isNaN(value)) return '—'
  const diff = Math.max(0, now - value)
  const minutes = Math.floor(diff / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}
