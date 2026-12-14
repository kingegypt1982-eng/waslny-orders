import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ApiError, api } from './api-client'
import { adminErrorText } from './admin-access'
import {
  supportRoleLabel,
  supportStatusLabel,
  supportTime,
  type SupportRow,
} from './support-view'

type TicketPage = { items: SupportRow[]; nextCursor: string | null }

/** Compact read-only list of support tickets for one order or one user. */
export default function TicketList({
  orderId,
  userId,
  emptyText = 'لا توجد تذاكر.',
}: {
  orderId?: string
  userId?: string
  emptyText?: string
}) {
  const queryParams = new URLSearchParams({ limit: '20' })
  if (orderId) queryParams.set('orderId', orderId)
  if (userId) queryParams.set('userId', userId)
  const queryKey = orderId
    ? ['order-tickets', orderId]
    : ['user-tickets', userId ?? '']

  const tickets = useQuery<TicketPage, ApiError>({
    queryKey,
    queryFn: () => api<TicketPage>(`/admin/support/tickets?${queryParams.toString()}`),
    enabled: Boolean(orderId || userId),
  })

  if (tickets.isPending) {
    return <div className="empty-inline">جارٍ تحميل التذاكر…</div>
  }
  if (tickets.error) {
    return (
      <div className="empty-inline">
        {adminErrorText(tickets.error.code, tickets.error.status)}
      </div>
    )
  }

  const items = tickets.data?.items ?? []
  if (items.length === 0) {
    return <div className="empty-inline">{emptyText}</div>
  }

  return (
    <ul className="ticket-list">
      {items.map((ticket) => (
        <li key={ticket.id} className="ticket-list-item">
          <div className="ticket-list-main">
            <strong>{ticket.subject}</strong>
            <small>
              {ticket.user?.name ?? 'مستخدم غير معروف'} · {supportRoleLabel(ticket.user?.role)} ·{' '}
              {supportTime(ticket.lastActivityAt)}
            </small>
          </div>
          {ticket.initiatedByAdmin && <span className="admin-badge">بدأها الأدمن</span>}
          <span className={`status status-${ticket.status.toLowerCase()}`}>
            <i /> {supportStatusLabel(ticket.status)}
          </span>
          <Link className="text-link" to={`/support?ticket=${ticket.id}`}>
            فتح التذكرة
          </Link>
        </li>
      ))}
    </ul>
  )
}
