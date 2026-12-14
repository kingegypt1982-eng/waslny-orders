import ContactActions from './ContactActions'
import TicketList from './TicketList'
import { useAdminAccess } from './useAdminAccess'

export type OrderContact = {
  id?: string
  name: string
  phone?: string | null
}

export type OrderDetailsData = {
  id: string
  reference: string
  client?: OrderContact | null
  captain?: OrderContact | null
}

function PersonCard({
  role,
  contact,
  orderId,
  orderReference,
  canContact,
}: {
  role: string
  contact: OrderContact
  orderId: string
  orderReference: string
  canContact: boolean
}) {
  const phone = contact.phone?.trim() || null
  const initials = contact.name
    .split(' ')
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
  return (
    <article className="person-card">
      <div className="person-card-head">
        <span className="person-avatar">{initials}</span>
        <div>
          <span className="panel-kicker">{role}</span>
          <strong>{contact.name}</strong>
        </div>
      </div>
      <div className="person-card-phone">
        <span>الهاتف</span>
        <strong dir="ltr">{canContact && phone ? phone : '—'}</strong>
      </div>
      {contact.id && (
        <ContactActions
          target={{
            userId: contact.id,
            name: contact.name,
            phone,
            orderId,
            orderReference,
          }}
        />
      )}
    </article>
  )
}

/** Client/captain cards plus the order's support tickets (SUPPORT viewers). */
export default function OrderDetails({ order }: { order: OrderDetailsData }) {
  const { canAccess } = useAdminAccess()
  const canContact = canAccess('OPERATIONS') || canAccess('SUPPORT')

  return (
    <div className="order-details" dir="rtl">
      <div className="order-people-grid">
        {order.client ? (
          <PersonCard
            role="العميل"
            contact={order.client}
            orderId={order.id}
            orderReference={order.reference}
            canContact={canContact}
          />
        ) : (
          <div className="person-card person-card-empty">لا يوجد عميل مرتبط بهذا الطلب.</div>
        )}
        {order.captain ? (
          <PersonCard
            role="الكابتن"
            contact={order.captain}
            orderId={order.id}
            orderReference={order.reference}
            canContact={canContact}
          />
        ) : (
          <div className="person-card person-card-empty">لم يُسند كابتن لهذا الطلب.</div>
        )}
      </div>

      {canAccess('SUPPORT') && (
        <section className="order-tickets">
          <div className="order-tickets-head">
            <div>
              <div className="panel-kicker">الدعم</div>
              <h4>تذاكر هذا الطلب</h4>
            </div>
          </div>
          <TicketList orderId={order.id} emptyText="لا توجد تذاكر لهذا الطلب." />
        </section>
      )}
    </div>
  )
}
