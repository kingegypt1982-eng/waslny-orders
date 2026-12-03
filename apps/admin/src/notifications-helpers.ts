export type NotificationData = {
  role?: string
  userId?: string
  /** Advance-request notifications carry these. */
  requestId?: string
  captainId?: string
  amount?: string
  /** SOS_ALERT notifications carry the alert id. */
  sosId?: string
  /** SUPPORT_TICKET notifications carry the ticket id. */
  ticketId?: string
  kind?: string
  subject?: string
} | null | undefined

export function relativeTime(iso: string, now = Date.now()): string {
  const diff = Math.max(0, now - new Date(iso).getTime())
  const minutes = Math.floor(diff / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

export function notificationTarget(data: NotificationData, type?: string): { to: string; state?: { highlight?: string } } {
  if (type === 'ADVANCE_REQUESTED') return { to: '/advance-requests' }
  if (type === 'SOS_ALERT') return { to: '/sos' }
  if (type === 'SUPPORT_TICKET') {
    return { to: '/support', state: data?.ticketId ? { highlight: data.ticketId } : undefined }
  }
  const userId = data?.userId
  if (data?.role === 'CAPTAIN' && userId) return { to: `/captains/${userId}` }
  if (userId) return { to: '/clients', state: { highlight: userId } }
  return { to: '/clients' }
}

/**
 * ADVANCE_REQUESTED always renders as friendly Arabic copy — neither the raw
 * enum value nor the server's English draft ever reaches the panel.
 */
export function notificationDisplay(
  type: string,
  title: string,
  body: string,
  data?: NotificationData,
): { title: string; body: string } {
  if (type === 'ADVANCE_REQUESTED') {
    const amount = data?.amount
    return {
      title: 'طلب سلفة جديد',
      body: amount
        ? `طلب سلفة بمبلغ ${amount} EGP بانتظار مراجعة الإدارة.`
        : 'طلب سلفة بانتظار مراجعة الإدارة.',
    }
  }
  if (type === 'SUPPORT_TICKET') {
    const subject = data?.subject ? `"${data.subject}"` : 'تذكرة دعم'
    if (data?.kind === 'USER_REPLY') {
      return {
        title: 'رد جديد على تذكرة دعم',
        body: `${subject} — العميل ردّ على التذكرة.`,
      }
    }
    return {
      title: 'تذكرة دعم جديدة',
      body: `${subject} — تذكرة جديدة بانتظار الرد.`,
    }
  }
  return { title, body }
}
