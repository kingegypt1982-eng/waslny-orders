import { useState } from 'react'
import { MessageCircle, Phone, Send } from 'lucide-react'
import { useAdminAccess } from './useAdminAccess'
import { whatsappLink } from './messaging'
import MessageComposer from './MessageComposer'

export type ContactTarget = {
  userId: string
  name: string
  phone?: string | null
  orderId?: string | null
  orderReference?: string | null
}

/**
 * Phone follow-up actions shared by order cards, captain details and clients.
 * - «مراسلة» needs SUPPORT/EDIT (owners always have EDIT).
 * - «اتصال» and «واتساب» need any OPERATIONS or SUPPORT access.
 * The phone itself is only rendered by callers that already show it.
 */
export default function ContactActions({
  target,
  messageLabel = 'مراسلة',
}: {
  target: ContactTarget
  messageLabel?: string
}) {
  const { canAccess, canEdit } = useAdminAccess()
  const [open, setOpen] = useState(false)
  const canMessage = canEdit('SUPPORT')
  const canContact = canAccess('OPERATIONS') || canAccess('SUPPORT')
  const phone = target.phone?.trim() || null
  const whatsapp = whatsappLink(phone)

  if (!canMessage && !canContact) return null

  return (
    <>
      <div className="contact-actions">
        {canMessage && (
          <button
            type="button"
            className="button button-outline contact-button"
            onClick={() => setOpen(true)}
          >
            <Send size={13} /> {messageLabel}
          </button>
        )}
        {canContact && phone && (
          <a className="button button-outline contact-button" href={`tel:${phone}`}>
            <Phone size={13} /> اتصال
          </a>
        )}
        {canContact && whatsapp && (
          <a
            className="button button-outline contact-button"
            href={whatsapp}
            target="_blank"
            rel="noreferrer"
          >
            <MessageCircle size={13} /> واتساب
          </a>
        )}
      </div>
      {open && (
        <MessageComposer
          target={{
            userId: target.userId,
            name: target.name,
            orderId: target.orderId,
            orderReference: target.orderReference,
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}
