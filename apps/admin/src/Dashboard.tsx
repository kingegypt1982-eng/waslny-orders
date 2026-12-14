import { Fragment, lazy, Suspense, useEffect, useRef, useState, type FocusEvent } from 'react'
import { Link, NavLink, Navigate, Outlet, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Activity, AlertTriangle, ArrowRight, ArrowUpRight, Bike, Boxes, Check, ChevronDown, CircleDollarSign, ClipboardList, Download, Eye, Gift, Globe2, HandCoins, LayoutDashboard, LifeBuoy, MapPinned, Menu, MoreHorizontal, Search, Settings2, ShieldCheck, Smartphone, Undo2, UserPlus, Users, WalletCards, X } from 'lucide-react'
import './dashboard.css'
import { applicationReviewLabel, captainDocFields, documentBadge, documentBadgeLabel, isDocUploaded, missingApprovalDocuments } from './labels'
import { vehicleBrandLabel, vehicleModelLabel } from './vehicle-catalog'
import TopUpsPage from './TopUpsPage'
import AdvanceRequestsPage from './AdvanceRequestsPage'
import AppUpdatePage from './AppUpdatePage'
import SosPage from './SosPage'
import SupportPage from './SupportPage'
import OrderDetails from './OrderDetails'
import ContactActions from './ContactActions'
import TicketList from './TicketList'
import SiteSettingsPage from './SiteSettingsPage'
import SiteLeadsPage from './SiteLeadsPage'
import NotificationsBell from './NotificationsBell'
import AppDownloadsCard, { type AppDownloadStats } from './AppDownloadsCard'
import WelcomeOfferCard from './WelcomeOfferCard'
import WelcomeOfferPage from './WelcomeOfferPage'
import type { WelcomeOfferOverview } from './welcome-offer-view'
import ReferralsCard from './ReferralsCard'
import ReferralsPage from './ReferralsPage'
import type { ReferralOverview } from './referral-view'
import { API_BASE_URL } from './api-config'
import { ADMIN_DISABLED_MESSAGE_KEY, ApiError, api, handleUnauthorized } from './api-client'
import { AdminAccessProvider, useAdminAccess } from './useAdminAccess'
import { RequireSection } from './AdminSectionGuard'
import { sectionForPath } from './admin-access'
import TeamPage from './TeamPage'
import AuditLogPage from './AuditLogPage'
import {
  buildPricingPayload,
  describeApiSaveError,
  fieldLabel,
  formFromSettings,
  normalizeNumericInput,
  validatePricingForm,
  type FieldErrors,
  type PricingFieldKey,
  type PricingForm,
  type PricingPayload,
} from './pricing-form'

// Leaflet and OpenStreetMap are only needed on one screen, so the page (and its
// CSS) stays in its own chunk instead of inflating the main admin bundle.
const CaptainsMapPage = lazy(() => import('./CaptainsMapPage'))

type PricingRecord = Record<string, unknown>
type Order = { id: string; reference: string; status: string; pickupLabel: string; deliveryLabel: string; price: number; createdAt: string; client?: { id: string; name: string; email?: string; phone?: string | null }; captain?: { id?: string; name: string; phone?: string | null } | null }
type DocumentReview = {
  status: 'REQUESTED' | 'SUBMITTED' | 'APPROVED'
  reason?: string | null
  requestedAt?: string
  requestedBy?: string
  submittedAt?: string | null
}
type Captain = {
  id: string; status: string; vehicleType: string; vehiclePlate: string; createdAt: string
  nationalIdDocument: string; nationalIdBackDocument?: string; licenseDocument: string; licenseBackDocument?: string
  vehicleDocument: string; vehicleBackDocument?: string; vehiclePhotoDocument?: string; profilePhotoDocument?: string
  nationalIdLast4?: string | null; dateOfBirth?: string | null; governorate?: string | null
  licenseNumber?: string | null; vehicleRegistrationNumber?: string | null
  vehicleMake?: string | null; vehicleModel?: string | null; vehicleColor?: string | null
  rejectionReason?: string | null; approvedAt?: string | null; reviewedAt?: string | null
  documentStates?: Record<string, string>
  documentReviews?: Record<string, DocumentReview>
  hasSubmittedDocuments?: boolean
  user: { id: string; name: string; email: string; phone?: string | null; wallet?: { balance: number } | null }
}
type Client = { id: string; name: string; email: string; phone?: string; suspendedAt?: string | null; createdAt?: string; _count?: { clientOrders: number } }
type WalletRecord = { id: string; name: string; email: string; wallet: { balance: number } | null; walletTransactions: { id: string; amount: number; type: string; createdAt: string; note?: string | null }[] }
type DashboardData = {
  clients: number
  captains: number
  pendingCaptains: number
  openOrders: number
  completedOrders: number
  revenue: number
  commission: number
  recentOrders: Order[]
  weeklyRevenue?: { date: string; day: string; revenue: number; commission: number; orders: number }[]
}
const navigation: { label: string; to: string; icon: typeof Users; stat?: 'openOrders' | 'pendingCaptains' }[] = [
  { label: 'Overview', to: '/', icon: LayoutDashboard },
  { label: 'Orders', to: '/orders', icon: ClipboardList, stat: 'openOrders' },
  { label: 'Captains', to: '/captains', icon: Bike, stat: 'pendingCaptains' },
  { label: 'خريطة الكباتن', to: '/captains-map', icon: MapPinned },
  { label: 'Clients', to: '/clients', icon: Users },
  { label: 'Wallets', to: '/wallets', icon: WalletCards },
  { label: 'Top-ups', to: '/topups', icon: CircleDollarSign },
  { label: 'Advance requests', to: '/advance-requests', icon: HandCoins },
  { label: 'Commission refunds', to: '/commission-refunds', icon: Undo2 },
  { label: 'App update', to: '/app-update', icon: Smartphone },
  { label: 'Welcome offer', to: '/welcome-offer', icon: Gift },
  { label: 'Referrals', to: '/referrals', icon: UserPlus },
  { label: 'SOS alerts', to: '/sos', icon: AlertTriangle },
  { label: 'Support', to: '/support', icon: LifeBuoy },
  { label: 'Registration leads', to: '/site-leads', icon: UserPlus },
  { label: 'Site settings', to: '/site-settings', icon: Globe2 },
  { label: 'Reports', to: '/reports', icon: Activity },
]

const manageNavigation: { label: string; to: string; icon: typeof Users }[] = [
  { label: 'Pricing', to: '/pricing', icon: CircleDollarSign },
  { label: 'Settings', to: '/settings', icon: Settings2 },
  { label: 'Team', to: '/team', icon: Users },
  { label: 'Audit log', to: '/audit-log', icon: ClipboardList },
]

const TODAY_LABEL = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }).toUpperCase()

// Single source of truth for money in the admin web (the mobile app uses
// moneyLabel()/currencyLabel() from core/texts.dart with the same shape).
const CURRENCY = 'EGP'
const money = (value: unknown) => `${CURRENCY} ${Number(value ?? 0).toFixed(2)}`

function useData<T>(key: string, path: string, enabled = true) {
  return useQuery<T, ApiError>({
    queryKey: [key],
    queryFn: () => api<T>(path),
    enabled,
  })
}

function QueryError({ error, retry }: { error: { message: string } | null | undefined; retry?: () => void }) {
  if (!error) return null
  return <div className="error-banner" role="alert"><span><strong>Data not loaded:</strong> {error.message}</span>{retry && <button className="button button-outline" onClick={() => retry()}>Retry</button>}</div>
}

export function Frame() {
  const [menuOpen, setMenuOpen] = useState(false)
  const location = useLocation()
  const { canAccess } = useAdminAccess()
  const { data: stats } = useData<DashboardData>('dashboard', '/admin/dashboard')
  const navScroll = useRef<HTMLDivElement>(null)
  const workspaceItems = navigation.filter((item) => canAccess(sectionForPath(item.to)))
  const manageItems = manageNavigation.filter((item) => canAccess(sectionForPath(item.to)))
  const section = location.pathname.startsWith('/captains-map')
    ? 'خريطة الكباتن'
    : location.pathname.startsWith('/captains/')
      ? 'Captain review'
      : [...navigation, ...manageNavigation].find((item) => item.to === location.pathname)?.label ?? 'Overview'

  // The menu scrolls on its own, so keep the current route in view.
  useEffect(() => {
    const active = navScroll.current?.querySelector<HTMLElement>('.nav-item.active')
    active?.scrollIntoView({ block: 'nearest' })
  }, [location.pathname, menuOpen])

  // Tabbing through a long menu must not leave the focused link off-screen.
  const revealFocusedNav = (event: FocusEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (target.classList.contains('nav-item')) {
      target.scrollIntoView({ block: 'nearest' })
    }
  }

  return <div className="shell"><aside className={`sidebar ${menuOpen ? 'sidebar-open' : ''}`}>
    <div className="sidebar-header">
      <Link to="/" className="brand" onClick={() => setMenuOpen(false)}><span className="brand-mark"><Boxes size={19} /></span>wasalny<span className="brand-light">orders</span></Link>
      <div className="workspace"><span className="workspace-avatar">W</span><span><strong>Wasalny Logistics</strong><small>Operations workspace</small></span><ChevronDown size={15} /></div>
    </div>
    <div className="sidebar-scroll" ref={navScroll} onFocus={revealFocusedNav}>
      {workspaceItems.length > 0 && <><span className="nav-caption">WORKSPACE</span><nav className="main-nav">{workspaceItems.map(({ label, to, icon: Icon, stat }) => { const badge = stat ? stats?.[stat] : undefined; return <NavLink key={to} to={to} end={to === '/'} onClick={() => setMenuOpen(false)} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}><Icon size={18} /><span>{label}</span>{badge != null && badge > 0 && <b>{badge}</b>}</NavLink> })}</nav></>}
      {manageItems.length > 0 && <><span className="nav-caption nav-caption-bottom">MANAGE</span><nav className="main-nav">{manageItems.map(({ label, to, icon: Icon }) => <NavLink key={to} to={to} onClick={() => setMenuOpen(false)} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}><Icon size={18} /><span>{label}</span></NavLink>)}</nav></>}
    </div>
    <div className="sidebar-bottom"><div className="help-row"><span className="help-icon"><LifeBuoy size={17} /></span><span><strong>Need a hand?</strong><small>Visit the help center</small></span></div><div className="account-row"><span className="account-avatar">AM</span><span><strong>Admin Manager</strong><small>Administrator</small></span><MoreHorizontal size={18} /></div></div>
  </aside>{menuOpen && <button className="mobile-scrim" onClick={() => setMenuOpen(false)} aria-label="Close navigation" />}
    <main className="main-area"><header className="topbar"><div className="topbar-left"><button className="icon-button mobile-menu" onClick={() => setMenuOpen(true)} aria-label="Open navigation"><Menu size={19} /></button><span className="breadcrumb">Workspace <span>/</span> <strong>{section}</strong></span></div><div className="topbar-actions"><span className="live-indicator"><i /> All systems operational</span><NotificationsBell api={api} /><span className="topbar-divider" /><button className="top-user" aria-label="Administrator menu"><span className="account-avatar">AM</span><ChevronDown size={14} /></button></div></header><div className="page-content"><Outlet /></div></main>
  </div>
}
function Heading({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: React.ReactNode }) {
  return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{description}</p></div>{action}</div>
}
function Metric({ label, value, change, icon: Icon, tone = 'mint' }: { label: string; value: string; change?: string; icon: typeof Users; tone?: string }) {
  return <article className="metric-card"><div className="metric-top"><span>{label}</span><span className={`metric-icon ${tone}`}><Icon size={17} /></span></div><div className="metric-value">{value}</div>{change && <div className="metric-foot"><span className="trend"><ArrowUpRight size={13} />{change}</span><span>vs last week</span></div>}</article>
}
function Status({ value }: { value: string }) {
  const labels: Record<string, string> = { PENDING: 'Pending', SEARCHING_CAPTAIN: 'Finding captain', ACCEPTED: 'Accepted', ARRIVED_AT_PICKUP: 'At pickup', PICKED_UP: 'Picked up', ON_THE_WAY: 'On the way', DELIVERED: 'Delivered', COMPLETED: 'Completed', CANCELLED: 'Cancelled', ACTIVE: 'Approved', APPROVED: 'Approved', REJECTED: 'Rejected', SUSPENDED: 'Suspended', PROCESSING: 'Processing', PAID: 'Paid', REFUNDED: 'Refunded', FAILED: 'Failed', OPEN: 'Open', RECOVERED: 'Recovered', CLOSED: 'Closed' }
  return <span className={`status status-${value.toLowerCase()}`}><i />{labels[value] ?? value}</span>
}
function OrdersTable({ rows }: { rows: Order[] }) {
  return <div className="table-scroll"><table><thead><tr><th>ORDER</th><th>ROUTE</th><th>CLIENT</th><th>CAPTAIN</th><th>VALUE</th><th>STATUS</th><th /></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td><strong className="mono">{row.reference}</strong><small>{new Date(row.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</small></td><td><div className="route-cell"><span>{row.pickupLabel}</span><span>{row.deliveryLabel}</span></div></td><td>{row.client?.name ?? '—'}</td><td>{row.captain?.name ?? <span className="muted">Unassigned</span>}</td><td className="amount">{money(row.price)}</td><td><Status value={row.status} /></td><td><button className="row-menu" aria-label={`More actions ${row.reference}`}><MoreHorizontal size={18} /></button></td></tr>)}</tbody></table></div>
}
function Toolbar({ value, setValue, placeholder }: { value: string; setValue: (value: string) => void; placeholder: string }) {
  return <div className="table-toolbar"><label className="search-field"><Search size={16} /><input value={value} onChange={(event) => setValue(event.target.value)} placeholder={placeholder} /></label><button className="icon-button filter-button" aria-label="Filter results"><Activity size={16} /></button></div>
}

function RevenueChart({ data }: { data?: { date: string; day: string; revenue: number; commission: number; orders: number }[] }) {
  if (!data || data.length === 0) {
    return <div className="chart-placeholder">لا توجد بيانات تسليم مسجلة لهذا الأسبوع بعد.</div>
  }
  const maxRevenue = Math.max(...data.map((d) => d.revenue), 50)
  const totalRevenue = data.reduce((sum, d) => sum + d.revenue, 0)
  const totalCommission = data.reduce((sum, d) => sum + d.commission, 0)

  return (
    <>
      <div className="chart-legend">
        <span><i /> Gross delivery ({money(totalRevenue)})</span>
        <span style={{ marginLeft: 14 }}><i style={{ background: '#bc8150' }} /> Commission ({money(totalCommission)})</span>
        <strong>7-Day Performance</strong>
      </div>
      <div className="chart-wrap" style={{ display: 'flex', alignItems: 'flex-end', gap: '10px', padding: '16px 4px 6px' }}>
        {data.map((item, idx) => {
          const heightPct = Math.max(8, Math.round((item.revenue / maxRevenue) * 100))
          return (
            <div key={idx} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', height: '100%', justifyContent: 'flex-end' }}>
              <span style={{ fontSize: '9px', color: '#278263', fontWeight: 600, marginBottom: '4px' }}>
                {item.revenue > 0 ? `${item.revenue}` : ''}
              </span>
              <div
                style={{
                  width: '100%',
                  maxWidth: '34px',
                  height: `${heightPct}%`,
                  background: 'linear-gradient(180deg, #247c62 0%, #2fb38f 100%)',
                  borderRadius: '4px 4px 0 0',
                  transition: 'height 0.3s ease',
                }}
                title={`${item.day} (${item.date}): ${money(item.revenue)} - ${item.orders} orders`}
              />
              <span style={{ fontSize: '10px', color: '#7b8980', marginTop: '6px', fontWeight: 500 }}>
                {item.day}
              </span>
            </div>
          )
        })}
      </div>
    </>
  )
}

function Overview() {
  const { canAccess } = useAdminAccess()
  const canOperations = canAccess('OPERATIONS')
  const canCaptains = canAccess('CAPTAINS')
  const canSupport = canAccess('SUPPORT')
  const canFinance = canAccess('FINANCE')
  const canGrowth = canAccess('GROWTH')
  const dashboard = useData<DashboardData>('dashboard', '/admin/dashboard')
  const orders = useData<Order[]>('orders', '/admin/orders', canOperations)
  const downloads = useData<AppDownloadStats>('app-downloads', '/admin/app-update/downloads', canGrowth)
  const welcomeOffer = useData<WelcomeOfferOverview>('welcome-offer', '/admin/welcome-offer', canGrowth)
  const referrals = useData<ReferralOverview>('referrals', '/admin/referrals', canGrowth)
  const data = dashboard.data
  const rows = orders.data ?? []
  const today = TODAY_LABEL
  const showChart = canFinance
  const showAttention = canCaptains
  return <><Heading eyebrow={today} title="Good morning, team" description="Here's what's moving across Wasalny today." action={<div className="heading-actions"><button className="button button-outline" onClick={() => window.print()}><Download size={15} /> Export</button></div>} />
    <QueryError error={dashboard.error} retry={dashboard.refetch} />
    {canOperations && <QueryError error={orders.error} retry={orders.refetch} />}
    <section className="metric-grid">
      {canFinance && <Metric label="Gross delivery value" value={money(data?.revenue ?? 0)} icon={CircleDollarSign} />}
      {canOperations && <Metric label="Orders in progress" value={String(data?.openOrders ?? 0)} icon={ClipboardList} tone="blue" />}
      {canCaptains && <Metric label="Active captains" value={String(data?.captains ?? 0)} icon={Bike} tone="orange" />}
      {canSupport && <Metric label="Registered clients" value={String(data?.clients ?? 0)} icon={Users} tone="rose" />}
    </section>
    {canGrowth && <AppDownloadsCard data={downloads.data} error={downloads.error} onRetry={downloads.refetch} />}
    {canGrowth && <WelcomeOfferCard data={welcomeOffer.data} error={welcomeOffer.error} onRetry={welcomeOffer.refetch} />}
    {canGrowth && <ReferralsCard data={referrals.data} error={referrals.error} onRetry={referrals.refetch} />}
    {(showChart || showAttention) && <section className="overview-grid">
      {showChart && <article className="panel activity-panel"><div className="panel-heading"><div><div className="panel-kicker">PERFORMANCE</div><h2>Delivery activity</h2></div></div><RevenueChart data={data?.weeklyRevenue} /></article>}
      {showAttention && <article className="panel attention-panel"><div className="panel-heading"><div><div className="panel-kicker">NEEDS ATTENTION</div><h2>On your radar</h2></div><span className="attention-count">{data?.pendingCaptains ?? 0}</span></div><div className="attention-list"><Link to="/captains" className="attention-item"><span className="attention-icon attention-amber"><ShieldCheck size={17} /></span><span><strong>Captain applications</strong><small>{data?.pendingCaptains ?? 0} waiting for review</small></span><ArrowRight size={16} /></Link></div><div className="attention-footer"><span><i /> Pending applications show up here from live data</span></div></article>}
    </section>}
    {canOperations && <section className="panel table-panel"><div className="panel-heading table-heading"><div><div className="panel-kicker">LIVE OPERATIONS</div><h2>Recent orders</h2></div><Link to="/orders" className="text-link">View all orders <ArrowRight size={15} /></Link></div>{orders.error ? null : rows.length === 0 ? <div className="empty-inline">{orders.isPending ? 'Loading…' : 'No orders yet.'}</div> : <OrdersTable rows={rows.slice(0, 5)} />}</section>}
    <div className="dashboard-foot"><span><i /> {dashboard.isPending ? 'Loading…' : dashboard.error ? 'Stats unavailable' : 'Updated just now'}</span>{canFinance && <span>Delivery commission earned <strong>{money(data?.commission ?? 0)}</strong> this month</span>}</div>
  </>
}
export function OrdersPage() {
  const cache = useQueryClient()
  const { canEdit } = useAdminAccess()
  const [searchParams] = useSearchParams()
  const orderParam = searchParams.get('orderId') ?? ''
  const [search, setSearch] = useState('')
  const [actionError, setActionError] = useState('')
  const [manualDetailsId, setManualDetailsId] = useState<string | null>(null)
  const orders = useData<Order[]>('orders', '/admin/orders')
  const captains = useData<Captain[]>('captains', '/admin/captains')
  const data = orders.data ?? []
  const update = useMutation({ mutationFn: ({ id, changes }: { id: string; changes: { status?: string; captainId?: string } }) => api(`/admin/orders/${id}`, { method: 'PATCH', body: JSON.stringify(changes) }), onSuccess: () => { setActionError(''); cache.invalidateQueries({ queryKey: ['orders'] }) }, onError: (error) => setActionError(error.message) })
  const filtered = data.filter((row) => `${row.reference} ${row.pickupLabel} ${row.deliveryLabel} ${row.client?.name ?? ''}`.toLowerCase().includes(search.toLowerCase()))
  const editable = canEdit('OPERATIONS')
  const statuses = ['PENDING', 'SEARCHING_CAPTAIN', 'ACCEPTED', 'ARRIVED_AT_PICKUP', 'PICKED_UP', 'ON_THE_WAY', 'DELIVERED', 'COMPLETED', 'CANCELLED']
  // The support page links here with ?orderId=<id>, so the matching order opens
  // its contacts and ticket history right away without an extra render.
  const detailsId = manualDetailsId ?? orderParam
  return <><Heading eyebrow="DELIVERY OPERATIONS" title="Orders" description="Track every shipment from pickup request to completion." action={<button className="button button-outline" onClick={() => window.print()}><Download size={15} /> Export orders</button>} /><QueryError error={orders.error} retry={orders.refetch} /><QueryError error={actionError ? { message: actionError } : null} retry={() => setActionError('')} /><section className="panel table-panel"><Toolbar value={search} setValue={setSearch} placeholder="Search by order, place, or client" /><div className="table-scroll"><table><thead><tr><th>ORDER</th><th>ROUTE</th><th>CLIENT</th><th>VALUE</th><th>STATUS</th><th>CAPTAIN</th><th>ACTIONS</th></tr></thead><tbody>{filtered.map((row) => <Fragment key={row.id}><tr><td><strong className="mono">{row.reference}</strong></td><td><div className="route-cell"><span>{row.pickupLabel}</span><span>{row.deliveryLabel}</span></div></td><td>{row.client?.name ?? '—'}</td><td className="amount">{money(row.price)}</td><td><select aria-label={`Change ${row.reference} status`} className="table-select" value={row.status} disabled={!editable || update.isPending} onChange={(event) => update.mutate({ id: row.id, changes: { status: event.target.value } })}>{statuses.map((status) => <option key={status} value={status}>{status.replaceAll('_', ' ')}</option>)}</select></td><td><select aria-label={`Assign ${row.reference} captain`} className="table-select captain-select" value={row.captain?.id ?? ''} disabled={!editable || update.isPending} onChange={(event) => update.mutate({ id: row.id, changes: { captainId: event.target.value } })}><option value="">Unassigned</option>{(captains.data ?? []).filter((captain) => captain.status === 'ACTIVE').map((captain) => <option key={captain.user.id} value={captain.user.id}>{captain.user.name}</option>)}</select></td><td><button className="text-action" aria-label={`تفاصيل الطلب ${row.reference}`} aria-expanded={detailsId === row.id} onClick={() => setManualDetailsId(detailsId === row.id ? '' : row.id)}><Eye size={14} /> {detailsId === row.id ? 'إخفاء' : 'تفاصيل'}</button></td></tr>{detailsId === row.id && <tr className="order-detail-row"><td colSpan={7}><OrderDetails order={row} /></td></tr>}</Fragment>)}</tbody></table></div>{!orders.error && filtered.length === 0 && <div className="empty-inline">{orders.isPending ? 'Loading…' : 'No orders match this search.'}</div>}</section></>
}
function useAuthBlobUrl(userId: string, docType: string, uploaded: boolean) {
  const [url, setUrl] = useState<string | null>(null)
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'missing' | 'error'>('idle')
  useEffect(() => {
    if (!uploaded || !userId) { setState('missing'); return }
    const token = localStorage.getItem('wasalny-admin-token')
    if (!token) { setState('missing'); return }
    let objectUrl: string | null = null
    let cancelled = false
    setState('loading')
    fetch(`${API_BASE_URL}/admin/captains/${userId}/documents/${docType}`, { headers: { Authorization: `Bearer ${token}` } })
      .then(async (response) => {
        if (response.status === 401) { handleUnauthorized(); throw new Error('unauthorized') }
        if (!response.ok) throw new Error(response.status === 404 ? 'missing' : 'failed')
        const blob = await response.blob()
        if (cancelled) return
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
        setState('ready')
      })
      .catch(() => { if (!cancelled) setState('error') })
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [userId, docType, uploaded])
  return { url, state }
}

function DocumentTile({
  userId, docType, label, uploaded, storageState, review, onRequest, onAccept, busy,
}: {
  userId: string
  docType: string
  label: string
  uploaded: boolean
  storageState?: string
  review?: DocumentReview
  onRequest: (docType: string, label: string) => void
  onAccept: (docType: string) => void
  busy: boolean
}) {
  const { url, state } = useAuthBlobUrl(userId, docType, uploaded)
  const badge = documentBadge(storageState, review?.status)
  const badgeLabel = documentBadgeLabel(badge)
  return <figure className="doc-tile">
    {state === 'ready' && url
      ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={label} /></a>
      : <div className="doc-missing">
          <span>{label}</span>
          <small>{state === 'error' ? 'Failed to load' : badgeLabel}</small>
        </div>}
    <figcaption>{label}{badge && <span className={`doc-badge doc-badge-${badge}`}>{badgeLabel}</span>}</figcaption>
    {review?.status === 'REQUESTED' && review.reason && <p className="doc-reason">{review.reason}</p>}
    <div className="doc-actions">
      <button type="button" className="text-action" aria-label={`Request re-upload ${label}`} disabled={busy} onClick={() => onRequest(docType, label)}>Request re-upload</button>
      {review?.status === 'SUBMITTED' && <button type="button" className="text-action" aria-label={`Accept document ${label}`} disabled={busy} onClick={() => onAccept(docType)}>Accept document</button>}
    </div>
  </figure>
}

function DetailItem({ label, value }: { label: string; value?: string | null }) {
  return <div className="detail-item"><span>{label}</span><strong>{value?.trim() ? value : '—'}</strong></div>
}

export function CaptainReviewPage() {
  const { userId = '' } = useParams()
  const cache = useQueryClient()
  const { canEdit, canAccess } = useAdminAccess()
  const tokenPresent = Boolean(localStorage.getItem('wasalny-admin-token'))
  const canManage = canEdit('CAPTAINS')
  useEffect(() => { if (!tokenPresent) handleUnauthorized() }, [tokenPresent])
  const { data: captain, isLoading, error, refetch } = useQuery({
    queryKey: ['captain', userId],
    queryFn: () => api<Captain>(`/admin/captains/${userId}`),
    enabled: tokenPresent && Boolean(userId),
  })
  const [rejectOpen, setRejectOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [message, setMessage] = useState('')
  const approve = useMutation({
    mutationFn: () => api(`/admin/captains/${userId}/approve`, { method: 'POST' }),
    onSuccess: () => { setMessage('Captain approved. The account is now active.'); cache.invalidateQueries({ queryKey: ['captain', userId] }); cache.invalidateQueries({ queryKey: ['captains'] }) },
    onError: (error) => setMessage(error.message),
  })
  const reject = useMutation({
    mutationFn: () => api(`/admin/captains/${userId}/reject`, { method: 'POST', body: JSON.stringify({ reason }) }),
    onSuccess: () => { setRejectOpen(false); setReason(''); setMessage('Application rejected. The captain can see the reason and resubmit documents.'); cache.invalidateQueries({ queryKey: ['captain', userId] }); cache.invalidateQueries({ queryKey: ['captains'] }) },
    onError: (error) => setMessage(error.message),
  })
  const [requestDoc, setRequestDoc] = useState<{ docType: string; label: string } | null>(null)
  const [requestReason, setRequestReason] = useState('')
  const requestReupload = useMutation({
    mutationFn: ({ docType, reason }: { docType: string; reason: string }) => api(`/admin/captains/${userId}/documents/${docType}/request-reupload`, { method: 'POST', body: JSON.stringify({ reason }) }),
    onSuccess: (_data, variables) => {
      const label = captainDocFields.find(([docType]) => docType === variables.docType)?.[1] ?? 'document'
      setRequestDoc(null)
      setRequestReason('')
      setMessage(`Re-upload requested for ${label}. The captain can see the reason and upload it again.`)
      cache.invalidateQueries({ queryKey: ['captain', userId] })
      cache.invalidateQueries({ queryKey: ['captains'] })
    },
    onError: (error) => setMessage(error.message),
  })
  const acceptDocument = useMutation({
    mutationFn: (docType: string) => api(`/admin/captains/${userId}/documents/${docType}/accept`, { method: 'POST' }),
    onSuccess: () => {
      setMessage('Document accepted.')
      cache.invalidateQueries({ queryKey: ['captain', userId] })
      cache.invalidateQueries({ queryKey: ['captains'] })
    },
    onError: (error) => setMessage(error.message),
  })
  const openRequest = (docType: string, label: string) => {
    setRequestDoc({ docType, label })
    setRequestReason('')
    setMessage('')
  }
  if (!tokenPresent) return <><Heading eyebrow="CAPTAIN REVIEW" title="Sign in required" description="Sign in from the login page to review applications." /></>
  if (error) return <><Heading eyebrow="CAPTAIN REVIEW" title="Could not load this application" description="The captain application could not be fetched from the API." /><QueryError error={error} retry={refetch} /></>
  if (isLoading || !captain) return <><Heading eyebrow="CAPTAIN REVIEW" title={isLoading ? 'Loading…' : 'Application not found'} description={isLoading ? 'Fetching the captain application.' : 'This captain application does not exist.'} /></>
  const missingDocs = missingApprovalDocuments(captain.documentStates)
  const canApprove = missingDocs.length === 0 && captain.status !== 'ACTIVE'
  return <>
    <Heading
      eyebrow="CAPTAIN REVIEW"
      title={captain.user.name}
      description={`Application submitted ${new Date(captain.createdAt).toLocaleDateString()}`}
      action={<div className="heading-actions"><Status value={captain.status} />
        {canManage && (captain.status === 'PENDING' || captain.status === 'REJECTED')
          ? <div className="inline-actions">
              <button className="button button-primary" disabled={!canApprove || approve.isPending} title={canApprove ? 'Approve captain' : `Documents not verified: ${missingDocs.join(', ')}`} onClick={() => approve.mutate()}><Check size={15} /> Approve</button>
              <button className="button button-outline" disabled={reject.isPending} onClick={() => { setRejectOpen(true); setMessage('') }}><X size={15} /> Reject</button>
            </div>
          : null}
      </div>}
    />
    {message && <p className="form-message review-message">{message}</p>}
    {canManage && !canApprove && (captain.status === 'PENDING' || captain.status === 'REJECTED') && missingDocs.length > 0 && (
      <p className="approval-hint" role="status">Approval needs every document verified as uploaded. Missing or unverified: {missingDocs.join(', ')}.</p>
    )}
    {captain.status === 'REJECTED' && captain.rejectionReason && <div className="review-warning"><strong>Rejection reason:</strong> {captain.rejectionReason}</div>}
    <div className="review-layout">
      <section className="panel settings-panel">
        <div className="panel-heading"><div><div className="panel-kicker">APPLICANT</div><h2>Captain details</h2></div><span className="settings-icon"><ShieldCheck size={18} /></span></div>
        <div className="detail-grid">
          <DetailItem label="Full name" value={captain.user.name} />
          <DetailItem label="Email" value={captain.user.email} />
          <DetailItem label="Phone" value={captain.user.phone} />
          <DetailItem label="National ID" value={captain.nationalIdLast4 ? `•••• ${captain.nationalIdLast4}` : null} />
          <DetailItem label="Date of birth" value={captain.dateOfBirth ? new Date(captain.dateOfBirth).toLocaleDateString() : null} />
          <DetailItem label="Governorate" value={captain.governorate} />
          <DetailItem label="Driving license no." value={captain.licenseNumber} />
          <DetailItem label="Vehicle registration no." value={captain.vehicleRegistrationNumber} />
          <DetailItem label="Vehicle type" value={captain.vehicleType} />
          <DetailItem label="Plate" value={captain.vehiclePlate} />
          <DetailItem label="Make" value={vehicleBrandLabel(captain.vehicleMake)} />
          <DetailItem label="Model" value={vehicleModelLabel(captain.vehicleMake, captain.vehicleModel)} />
          <DetailItem label="Color" value={captain.vehicleColor} />
          <DetailItem label="Wallet" value={captain.user.wallet ? money(captain.user.wallet.balance) : null} />
          <DetailItem label="Approved at" value={captain.approvedAt ? new Date(captain.approvedAt).toLocaleString() : null} />
          <DetailItem label="Reviewed at" value={captain.reviewedAt ? new Date(captain.reviewedAt).toLocaleString() : null} />
        </div>
      </section>
      <section className="panel settings-panel">
        <div className="panel-heading"><div><div className="panel-kicker">DOCUMENTS</div><h2>{missingDocs.length === 0 ? `All ${captainDocFields.length} documents uploaded` : `${missingDocs.length} of ${captainDocFields.length} documents missing`}</h2></div></div>
        <div className="doc-grid">
          {captainDocFields.map(([docType, label, field]) => {
            const storageState = captain.documentStates?.[docType]
            const review = captain.documentReviews?.[docType]
            const uploaded = storageState ? storageState === 'uploaded' : isDocUploaded(captain[field as keyof Captain] as string | null | undefined)
            return <DocumentTile
              key={docType}
              userId={userId}
              docType={docType}
              label={label}
              uploaded={uploaded}
              storageState={storageState}
              review={review}
              onRequest={openRequest}
              onAccept={(type) => acceptDocument.mutate(type)}
              busy={requestReupload.isPending || acceptDocument.isPending}
            />
          })}
        </div>
      </section>
    </div>
    {canAccess('SUPPORT') && (
      <section className="panel settings-panel captain-support-panel">
        <div className="panel-heading">
          <div>
            <div className="panel-kicker">SUPPORT</div>
            <h2>آخر التذاكر</h2>
          </div>
          <ContactActions
            messageLabel="إرسال رسالة"
            target={{ userId: captain.user.id, name: captain.user.name, phone: captain.user.phone }}
          />
        </div>
        <TicketList userId={captain.user.id} emptyText="لا توجد تذاكر لهذا الكابتن." />
      </section>
    )}
    {rejectOpen && <div className="modal-scrim" role="dialog" aria-modal="true">
      <div className="modal-card">
        <div className="panel-heading"><div><div className="panel-kicker">REJECT APPLICATION</div><h2>Why is this application rejected?</h2></div><button className="icon-button" aria-label="Close" onClick={() => setRejectOpen(false)}><X size={16} /></button></div>
        <p className="settings-copy">The captain will see this reason and can update their documents and resubmit.</p>
        <textarea className="reason-input" required minLength={3} rows={4} placeholder="e.g. The driving license image is unreadable" value={reason} onChange={(event) => setReason(event.target.value)} />
        <div className="modal-actions">
          <button className="button button-outline" onClick={() => setRejectOpen(false)}>Cancel</button>
          <button className="button button-primary" disabled={reason.trim().length < 3 || reject.isPending} onClick={() => reject.mutate()}>{reject.isPending ? 'Rejecting…' : 'Reject application'}</button>
        </div>
      </div>
    </div>}
    {requestDoc && <div className="modal-scrim" role="dialog" aria-modal="true">
      <div className="modal-card">
        <div className="panel-heading"><div><div className="panel-kicker">REQUEST RE-UPLOAD</div><h2>Why should this document be uploaded again?</h2></div><button className="icon-button" aria-label="Close" onClick={() => setRequestDoc(null)}><X size={16} /></button></div>
        <p className="settings-copy">The captain sees this reason and uploads {requestDoc.label} again. The account status does not change.</p>
        <textarea aria-label="Re-upload reason" className="reason-input" required minLength={3} maxLength={300} rows={4} placeholder="e.g. The license image is unreadable" value={requestReason} onChange={(event) => setRequestReason(event.target.value)} />
        <div className="modal-actions">
          <button className="button button-outline" onClick={() => setRequestDoc(null)}>Cancel</button>
          <button
            className="button button-primary"
            disabled={requestReason.trim().length < 3 || requestReason.trim().length > 300 || requestReupload.isPending}
            onClick={() => requestReupload.mutate({ docType: requestDoc.docType, reason: requestReason.trim() })}
          >{requestReupload.isPending ? 'Requesting...' : 'Request re-upload'}</button>
        </div>
      </div>
    </div>}
  </>
}

export function CaptainsPage() {
  const [filter, setFilter] = useState('PENDING')
  const captains = useData<Captain[]>('captains', '/admin/captains')
  const [search, setSearch] = useState('')
  const data = captains.data ?? []
  const filtered = data.filter((row) => (filter === 'ALL' || row.status === filter) && `${row.user.name} ${row.user.email}`.toLowerCase().includes(search.toLowerCase()))
  const pendingCount = data.filter((row) => row.status === 'PENDING').length
  const filters = ['ALL', 'PENDING', 'ACTIVE', 'REJECTED', 'SUSPENDED']
  return <><Heading eyebrow="FLEET MANAGEMENT" title="Captains" description="Review applications and manage your delivery fleet." action={<span className="pending-chip">{applicationReviewLabel(pendingCount)}</span>} /><QueryError error={captains.error} retry={captains.refetch} /><section className="panel table-panel">
    <div className="table-toolbar"><label className="search-field"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search captains" /></label><div className="filter-chips">{filters.map((value) => <button key={value} className={`chip ${filter === value ? 'chip-active' : ''}`} onClick={() => setFilter(value)}>{value === 'ALL' ? 'All' : value === 'ACTIVE' ? 'Approved' : value.charAt(0) + value.slice(1).toLowerCase()}</button>)}</div></div>
    <div className="table-scroll"><table><thead><tr><th>CAPTAIN</th><th>VEHICLE</th><th>NATIONAL ID</th><th>WALLET</th><th>STATUS</th><th>ACTIONS</th></tr></thead><tbody>{filtered.map((row) => <tr key={row.id}>
      <td><div className="person-cell"><span className="person-avatar">{row.user.name.split(' ').map((part) => part[0]).join('').slice(0, 2)}</span><span><strong>{row.user.name}</strong><small>{row.user.email}</small>{row.hasSubmittedDocuments && <span className="doc-badge doc-badge-submitted">Document re-uploaded</span>}</span></div></td>
      <td>{row.vehicleType ?? '—'}<small>{row.vehiclePlate ?? '—'}</small></td>
      <td className="mono">{row.nationalIdLast4 ? `•••• ${row.nationalIdLast4}` : '—'}</td>
      <td className="amount">{money(row.user.wallet?.balance ?? 0)}</td>
      <td><Status value={row.status} /></td>
      <td><Link className="text-link" to={`/captains/${row.user.id}`}><Eye size={14} /> Review</Link></td>
    </tr>)}</tbody></table></div>{!captains.error && filtered.length === 0 && <div className="empty-inline">{captains.isPending ? 'Loading…' : 'No captains match this filter.'}</div>}</section></>
}
export function ClientsPage() {
  const cache = useQueryClient()
  const location = useLocation()
  const { canAccess } = useAdminAccess()
  const highlight = (location.state as { highlight?: string } | null)?.highlight
  const clients = useData<Client[]>('clients', '/admin/clients')
  const [actionError, setActionError] = useState('')
  const [ticketsId, setTicketsId] = useState('')
  const suspension = useMutation({ mutationFn: ({ id, suspended }: { id: string; suspended: boolean }) => api(`/admin/users/${id}/suspension`, { method: 'PATCH', body: JSON.stringify({ suspended }) }), onSuccess: () => { setActionError(''); cache.invalidateQueries({ queryKey: ['clients'] }) }, onError: (error) => setActionError(error.message) })
  const [search, setSearch] = useState('')
  const editable = Boolean(localStorage.getItem('wasalny-admin-token'))
  const rows = (clients.data ?? []).filter((row) => `${row.name} ${row.email}`.toLowerCase().includes(search.toLowerCase()))
  return <><Heading eyebrow="CUSTOMER DIRECTORY" title="Clients" description="Manage shipment senders and their account activity." /><QueryError error={clients.error} retry={clients.refetch} /><QueryError error={actionError ? { message: actionError } : null} retry={() => setActionError('')} /><section className="panel table-panel"><Toolbar value={search} setValue={setSearch} placeholder="Search clients" /><div className="table-scroll"><table><thead><tr><th>CLIENT</th><th>PHONE</th><th>ORDERS</th><th>ACCOUNT</th><th>ACTIONS</th></tr></thead><tbody>{rows.map((row) => <Fragment key={row.id}><tr className={row.id === highlight ? 'highlight-row' : undefined}><td><div className="person-cell"><span className="person-avatar client-avatar">{row.name.slice(0, 2).toUpperCase()}</span><span><strong>{row.name}</strong><small>{row.email}</small></span></div></td><td>{row.phone ?? '—'}</td><td>{row._count?.clientOrders ?? 0}</td><td><Status value={row.suspendedAt ? 'SUSPENDED' : 'ACTIVE'} /></td><td><div className="client-actions">{canAccess('SUPPORT') && <button type="button" className="text-action" aria-expanded={ticketsId === row.id} onClick={() => setTicketsId(ticketsId === row.id ? '' : row.id)}>آخر التذاكر</button>}<ContactActions target={{ userId: row.id, name: row.name, phone: row.phone }} messageLabel="إرسال رسالة" /><button className="text-action" disabled={!editable || suspension.isPending} onClick={() => suspension.mutate({ id: row.id, suspended: !row.suspendedAt })}>{row.suspendedAt ? 'Restore' : 'Suspend'}</button></div></td></tr>{ticketsId === row.id && <tr className="client-tickets-row"><td colSpan={5}><div className="client-tickets"><h4>آخر التذاكر</h4><TicketList userId={row.id} emptyText="لا توجد تذاكر لهذا العميل." /></div></td></tr>}</Fragment>)}</tbody></table></div>{!clients.error && rows.length === 0 && <div className="empty-inline">{clients.isPending ? 'Loading…' : 'No clients match this search.'}</div>}</section></>
}
export function PricingPage() {
  const cache = useQueryClient()
  const pricing = useData<PricingRecord>('pricing', '/admin/pricing')
  const [form, setForm] = useState<PricingForm>(() => formFromSettings(pricing.data))
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [saveErrors, setSaveErrors] = useState<string[]>([])
  const [saved, setSaved] = useState(false)

  // The form must resync when the server payload changes after a refetch.
  useEffect(() => {
    if (!pricing.data) return
    // oxlint-disable-next-line react/set-state-in-effect
    setForm(formFromSettings(pricing.data))
    setFieldErrors({})
  }, [pricing.data])

  const mutation = useMutation({
    mutationFn: (payload: PricingPayload) => api('/admin/pricing', { method: 'PATCH', body: JSON.stringify(payload) }),
    onSuccess: async () => {
      setSaved(true)
      setSaveErrors([])
      setFieldErrors({})
      await cache.invalidateQueries({ queryKey: ['pricing'] })
    },
    onError: (error: unknown) => {
      setSaved(false)
      const lines = describeApiSaveError(error)
      setSaveErrors(lines.length ? lines : ['تعذر حفظ الإعدادات. تحقق من الاتصال بالخادم وحاول مجددًا.'])
    },
  })

  const change = (key: PricingFieldKey, value: string) => {
    setSaved(false)
    setForm((current) => ({ ...current, [key]: normalizeNumericInput(value) }))
    setFieldErrors((current) => ({ ...current, [key]: undefined }))
  }

  const submit = () => {
    const errors = validatePricingForm(form)
    setFieldErrors(errors)
    setSaved(false)
    const localErrors = Object.entries(errors).map(([key, message]) => `${fieldLabel(key as PricingFieldKey)}: ${message}`)
    if (localErrors.length) {
      setSaveErrors(localErrors)
      return
    }
    setSaveErrors([])
    mutation.mutate(buildPricingPayload(form))
  }

  const input = (key: PricingFieldKey, prefix?: string, suffix?: string) => (
    <span className="money-input">
      {prefix && <span>{prefix}</span>}
      <input
        type="text"
        inputMode="decimal"
        aria-label={fieldLabel(key)}
        value={form[key]}
        onChange={(event) => change(key, event.target.value)}
      />
      {fieldErrors[key] && <small className="field-error" role="alert">{fieldErrors[key]}</small>}
      {suffix && <span>{suffix}</span>}
    </span>
  )

  const readOnly = (value: unknown) => (value === null || value === undefined || value === '' ? '—' : String(value))
  const disabled = pricing.data?.disabledCategories
  const disabledText = Array.isArray(disabled) && disabled.length ? disabled.join(', ') : '—'

  return <>
    <Heading eyebrow="COMMERCIAL RULES" title="Pricing & commission" description="Set transparent, automatic rates for ready-shipment deliveries." />
    <QueryError error={pricing.error} retry={pricing.refetch} />
    {saveErrors.length > 0 && <div className="error-banner save-error" role="alert">
      <span><strong>تعذر حفظ الإعدادات</strong><ul>{saveErrors.map((line) => <li key={line}>{line}</li>)}</ul></span>
      <button className="button button-outline" onClick={() => setSaveErrors([])}>إغلاق</button>
    </div>}
    {saved && <div className="success-banner" role="status">تم حفظ الإعدادات بنجاح. تم تحديث القيم من الخادم.</div>}
    <div className="settings-grid">
      <section className="panel settings-panel">
        <div className="panel-heading"><div><div className="panel-kicker">DELIVERY RATE</div><h2>Price calculation</h2></div><span className="settings-icon"><CircleDollarSign size={18} /></span></div>
        <p className="settings-copy">Each order is priced from its pickup-to-dropoff distance. Clients see the final amount before confirming.</p>
        <div className="field-grid">
          <label>Base price{input('basePrice', CURRENCY)}</label>
          <label>Price per kilometre{input('pricePerKm', CURRENCY)}</label>
        </div>
        <div className="formula-note"><span>RATE FORMULA</span><strong>Base price + (distance × per km rate)</strong></div>
      </section>
      <section className="panel settings-panel">
        <div className="panel-heading"><div><div className="panel-kicker">CAPTAIN EARNINGS</div><h2>Commission & wallet</h2></div><span className="settings-icon orange-icon"><WalletCards size={18} /></span></div>
        <p className="settings-copy">Commission is reserved from a captain's wallet when an order is accepted.</p>
        <div className="field-grid">
          <label>Company commission{input('commissionPercent', undefined, '%')}</label>
          <label>Minimum wallet balance{input('minimumWalletBalance', CURRENCY)}</label>
          <label>Minimum top-up{input('minTopUpAmount', CURRENCY)}</label>
          <label>Maximum top-up{input('maxTopUpAmount', CURRENCY)}</label>
          <label>Payment fee % {input('paymentFeePercent', undefined, '%')}</label>
          <label>Fixed payment fee{input('paymentFeeFixed', CURRENCY)}</label>
          <label>Max per single advance{input('manualCreditMaxAmount', CURRENCY)}</label>
          <label>Max open advances per captain{input('advanceMaxOpenTotal', CURRENCY)}</label>
          <label>Minimum completed trips for advances{input('advanceMinCompletedTrips')}</label>
          <label className="checkbox-field">
            <span>Require one successful top-up</span>
            <input
              type="checkbox"
              checked={form.advanceRequiresTopUp}
              onChange={(event) => {
                setSaved(false)
                setForm((current) => ({ ...current, advanceRequiresTopUp: event.target.checked }))
              }}
            />
          </label>
          <label>Commission refund delay (hours){input('commissionRefundDelayHours')}</label>
          <label className="checkbox-field">
            <span>Delay captain release refund</span>
            <input
              type="checkbox"
              checked={form.captainReleaseRefundDelayed}
              onChange={(event) => {
                setSaved(false)
                setForm((current) => ({ ...current, captainReleaseRefundDelayed: event.target.checked }))
              }}
            />
          </label>
        </div>
        <div className="formula-note" dir="rtl"><span>أهلية طلب السلفة</span><strong>لا يستطيع المندوب طلب سلفة قبل إكمال عدد الرحلات المحدد، وإن فُعّل خيار الشحن فيجب أن ينجح شحن واحد على الأقل. القيمة 0 تعني بلا حد.</strong></div>
        <div className="formula-note"><span>DEFAULT COMMISSION</span><strong>{form.commissionPercent}% per delivery</strong></div>
      </section>
      <section className="panel settings-panel">
        <div className="panel-heading"><div><div className="panel-kicker">SEARCH &amp; PAYMENT</div><h2>Shared settings</h2></div><span className="settings-icon"><Settings2 size={18} /></span></div>
        <p className="settings-copy">These values belong to the same PricingSettings row. Search limits and currency are read-only here because UpdatePricingDto does not accept them.</p>
        <div className="detail-grid">
          <DetailItem label="Minimum search radius (km)" value={readOnly(pricing.data?.minRadiusKm)} />
          <DetailItem label="Maximum search radius (km)" value={readOnly(pricing.data?.maxRadiusKm)} />
          <DetailItem label="Currency" value={readOnly(pricing.data?.currency)} />
          <DetailItem label="Disabled categories" value={disabledText} />
        </div>
      </section>
      <div className="settings-save">
        <span>{saved ? 'تم حفظ الإعدادات بنجاح.' : 'Changes apply to new orders only.'}</span>
        <button className="button button-primary" onClick={submit} disabled={mutation.isPending}><Check size={15} />{mutation.isPending ? 'Saving…' : 'Save changes'}</button>
      </div>
    </div>
  </>
}

type Advance = {
  id: string; captainId: string; kind: 'ADVANCE'|'SETTLEMENT'; status: 'OPEN'|'RECOVERED'|'CLOSED'|'CANCELLED';
  amount: number|string; remainingAmount: number|string; currency: string; reason: string; idempotencyKey: string;
  createdAt: string; recoveredAt?: string|null; closedAt?: string|null;
  captain?: { id: string; name: string; email: string } | null;
  createdByAdmin?: { id: string; name: string } | null;
}

type CommissionRefundCaseRow = {
  id: string
  orderId: string
  captainId: string
  amount: number | string
  currency: string
  source: 'CLIENT_CANCEL' | 'ADMIN_CANCEL' | 'CAPTAIN_RELEASE'
  status: 'PENDING' | 'PROCESSING' | 'PAID' | 'REFUNDED' | 'FAILED' | 'CANCELLED'
  dueAt: string
  processedAt?: string | null
  cancelledByAdminId?: string | null
  walletTransactionId?: string | null
  createdAt: string
  updatedAt: string
  captain?: { id: string; name: string; email?: string | null } | null
  order?: { id: string; reference: string; status: string } | null
  walletTransaction?: { id: string; amount: number | string; createdAt: string } | null
}

export function WalletsPage() {
  const cache = useQueryClient()
  const { canEdit } = useAdminAccess()
  const canManage = canEdit('FINANCE')
  const wallets = useData<WalletRecord[]>('wallets', '/admin/wallets')
  const advances = useData<Advance[]>('advances', '/admin/advances?status=OPEN&take=100')
  // Single-advance limit lives in pricing settings (manualCreditMaxAmount),
  // not in a hard-coded MVP constant.
  const pricing = useData<PricingRecord>('pricing', '/admin/pricing')
  const maxPerAdvance = Number(pricing.data?.manualCreditMaxAmount ?? 0)
  const [showAdvance, setShowAdvance] = useState(false)
  const [advanceCaptainId, setAdvanceCaptainId] = useState('')
  const [advanceKind, setAdvanceKind] = useState<'ADVANCE'|'SETTLEMENT'>('ADVANCE')
  const [advanceAmount, setAdvanceAmount] = useState('')
  const [advanceReason, setAdvanceReason] = useState('')
  const [advanceKey, setAdvanceKey] = useState('')
  const [txType, setTxType] = useState('')
  const [actionMessage, setActionMessage] = useState('')
  const [actionError, setActionError] = useState('')
  const createAdvance = useMutation({
    mutationFn: () => api('/admin/captains/' + advanceCaptainId + '/advances', {
      method: 'POST',
      body: JSON.stringify({ kind: advanceKind, amount: Number(advanceAmount), reason: advanceReason.trim(), idempotencyKey: advanceKey.trim() || ('adv-' + Date.now()) }),
    }),
    onSuccess: () => {
      setActionError(''); setActionMessage('تم حفظ الرصيد اليدوي / التسوية.'); setShowAdvance(false);
      setAdvanceAmount(''); setAdvanceReason(''); setAdvanceKey('');
      cache.invalidateQueries({ queryKey: ['advances'] }); cache.invalidateQueries({ queryKey: ['wallets'] });
    },
    onError: (e: ApiError) => {
      setActionMessage('')
      // 422 = the pricing limits rejected the amount (they may have changed
      // since the modal opened). Never surface the English server text.
      setActionError(e.status === 422
        ? 'تجاوز المبلغ الحد المسموح للعملية الواحدة (حد السلفة الواحدة في صفحة التسعير). راجع الإعدادات وحاول مجددًا.'
        : e.message)
    },
  })
  const data = wallets.data ?? []
  const totalBalance = data.reduce((sum, row) => sum + Number(row.wallet?.balance ?? 0), 0)
  const transactions = data.flatMap((row) => row.walletTransactions.map((transaction) => ({ ...transaction, captain: row.name, captainId: row.id })))
    .filter((t) => !txType || t.type === txType)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 100)
  const openAdvances = advances.data ?? []
  return <>
    <Heading eyebrow="CAPTAIN FINANCES" title="Wallets & transactions" description="Monitor captain balances, manual advances, commission reservations, and top-ups." action={canManage ? <button className="button button-primary" onClick={() => { setAdvanceCaptainId(data[0]?.id ?? ''); setShowAdvance(true) }}>Add manual credit</button> : undefined} />
    <QueryError error={wallets.error} retry={wallets.refetch} />
    <QueryError error={advances.error} retry={advances.refetch} />
    {actionError && <div className="error-banner" role="alert"><span><strong>Action failed:</strong> {actionError}</span></div>}
    {actionMessage && <div className="success-banner" role="status">{actionMessage}</div>}
    <section className="metric-grid report-metrics"><Metric label="Captain wallets" value={String(data.length)} change="Active accounts" icon={Bike} /><Metric label="Total available balance" value={money(totalBalance)} change="Across all captains" icon={WalletCards} tone="blue" /><Metric label="Open advances" value={String(openAdvances.length)} change="Manual/temporary credits" icon={CircleDollarSign} tone="orange" /></section>

    <section className="panel table-panel">
      <div className="panel-heading table-heading"><div><div className="panel-kicker">OPEN ADVANCES</div><h2>Temporary credits / settlements</h2></div></div>
      <div className="table-scroll"><table><thead><tr><th>CAPTAIN</th><th>KIND</th><th>AMOUNT</th><th>REMAINING</th><th>STATUS</th><th>REASON</th><th>CREATED</th></tr></thead><tbody>{openAdvances.map((a) => <tr key={a.id}><td>{a.captain?.name ?? a.captainId}</td><td>{a.kind}</td><td className="amount">{money(a.amount)}</td><td className="amount">{money(a.remainingAmount)}</td><td><Status value={a.status === 'OPEN' ? 'PENDING' : a.status === 'RECOVERED' ? 'COMPLETED' : 'CANCELLED'} /></td><td>{a.reason}</td><td>{new Date(a.createdAt).toLocaleString()}</td></tr>)}</tbody></table></div>
      {!advances.error && openAdvances.length === 0 && <div className="empty-inline">{advances.isPending ? 'Loading...' : 'No open advances.'}</div>}
    </section>

    <section className="panel table-panel">
      <div className="panel-heading table-heading"><div><div className="panel-kicker">WALLET LEDGER</div><h2>Recent transactions</h2></div>
        <select className="table-select" aria-label="Filter transactions by type" value={txType} onChange={(e) => setTxType(e.target.value)}>
          <option value="">All types</option>
          {['TOP_UP','ORDER_COMMISSION','COMMISSION_REFUND','ADJUSTMENT','ADVANCE','ADVANCE_RECOVERY','WELCOME_BONUS','REFERRAL_BONUS'].map((t) => <option key={t} value={t}>{t.replaceAll('_',' ')}</option>)}
        </select>
      </div>
      <div className="table-scroll"><table><thead><tr><th>CAPTAIN</th><th>TYPE</th><th>DETAIL</th><th>DATE</th><th>AMOUNT</th></tr></thead><tbody>{transactions.map((transaction) => <tr key={transaction.id}><td>{transaction.captain}</td><td>{transaction.type.replaceAll('_', ' ')}</td><td>{transaction.note ?? '—'}</td><td>{new Date(transaction.createdAt).toLocaleString()}</td><td className="amount">{money(transaction.amount)}</td></tr>)}</tbody></table></div>
      {!wallets.error && transactions.length === 0 && <div className="empty-inline">{wallets.isPending ? 'Loading...' : 'No wallet transactions recorded yet.'}</div>}
    </section>

    {showAdvance && <div className="modal-scrim" role="dialog" aria-modal="true"><div className="modal-card">
      <div className="panel-heading"><div><div className="panel-kicker">MANUAL CREDIT</div><h2>Add advance / settlement</h2></div><button className="icon-button" aria-label="Close" onClick={() => setShowAdvance(false)}><X size={16} /></button></div>
      <p className="settings-copy">ADVANCE creates a temporary recoverable credit. SETTLEMENT creates a non-recoverable adjustment and requires a reason.</p>
      <div className="field-grid">
        <label>Captain<select className="table-select" value={advanceCaptainId} onChange={(e) => setAdvanceCaptainId(e.target.value)}>{data.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.email})</option>)}</select></label>
        <label>Kind<select className="table-select" value={advanceKind} onChange={(e) => setAdvanceKind(e.target.value as 'ADVANCE'|'SETTLEMENT')}><option value="ADVANCE">ADVANCE (recoverable)</option><option value="SETTLEMENT">SETTLEMENT (ADJUSTMENT)</option></select></label>
        <label>Amount<input type="number" min="0" max={advanceKind === 'ADVANCE' && maxPerAdvance > 0 ? String(maxPerAdvance) : undefined} step="0.01" value={advanceAmount} onChange={(e) => setAdvanceAmount(e.target.value)} /></label>
        <label>Idempotency key<input value={advanceKey} onChange={(e) => setAdvanceKey(e.target.value)} placeholder="unique key for retry safety" /></label>
      </div>
      {advanceKind === 'ADVANCE' && maxPerAdvance > 0 && <p className="settings-copy">Max per single advance: {money(maxPerAdvance)}. Repays automatically from successful top-ups.</p>}
      <label>Reason<textarea className="reason-input" rows={3} value={advanceReason} onChange={(e) => setAdvanceReason(e.target.value)} /></label>
      <div className="modal-actions">
        <button className="button button-outline" onClick={() => setShowAdvance(false)}>Cancel</button>
        <button className="button button-primary" disabled={createAdvance.isPending || !advanceCaptainId || !advanceAmount || !advanceReason.trim()} onClick={() => createAdvance.mutate()}>{createAdvance.isPending ? 'Saving...' : 'Save'}</button>
      </div>
    </div></div>}
  </>
}
function ReportsPage() {
  const reports = useData<DashboardData>('dashboard', '/admin/dashboard')
  const data = reports.data
  return <><Heading eyebrow="BUSINESS INTELLIGENCE" title="Reports" description="A clear read on completed deliveries and company earnings." action={<button className="button button-outline" onClick={() => window.print()}><Download size={15} /> Export report</button>} /><QueryError error={reports.error} retry={reports.refetch} /><section className="metric-grid report-metrics"><Metric label="Completed deliveries" value={Number(data?.completedOrders ?? 0).toLocaleString()} icon={Check} /><Metric label="Gross delivery value" value={money(data?.revenue ?? 0)} icon={ArrowUpRight} tone="blue" /><Metric label="Company commission" value={money(data?.commission ?? 0)} icon={CircleDollarSign} tone="orange" /></section><section className="panel activity-panel report-chart"><div className="panel-heading"><div><div className="panel-kicker">WEEKLY PERFORMANCE</div><h2>Delivery value</h2></div><span className="select-control">This week</span></div><RevenueChart data={data?.weeklyRevenue} /></section></>
}
function SettingsPage() {
  const token = localStorage.getItem('wasalny-admin-token')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState('')
  const login = useMutation({ mutationFn: () => api<{ accessToken: string }>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }), onSuccess: (data) => { localStorage.setItem('wasalny-admin-token', data.accessToken); window.location.assign('/') }, onError: (error) => setMessage(error.message) })
  return <><Heading eyebrow="WORKSPACE CONFIGURATION" title="Settings" description="Manage administrator access and service connectivity." /><div className="settings-grid"><section className="panel settings-panel"><div className="panel-heading"><div><div className="panel-kicker">ADMINISTRATOR ACCESS</div><h2>{token ? 'Connected session' : 'Connect your account'}</h2></div><span className="settings-icon"><ShieldCheck size={18} /></span></div>{token ? <><p className="settings-copy">This browser has an administrator access token.</p><button className="button button-outline" onClick={() => { localStorage.removeItem('wasalny-admin-token'); window.location.reload() }}>Sign out</button></> : <form className="access-form" onSubmit={(event) => { event.preventDefault(); login.mutate() }}><label>Admin email<input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="admin@wasalny.app" /></label><label>Password<input type="password" required value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter your password" /></label><button className="button button-primary" disabled={login.isPending}>{login.isPending ? 'Connecting…' : 'Connect administrator'}</button>{message && <p className="form-message">{message}</p>}</form>}</section><section className="panel settings-panel"><div className="panel-heading"><div><div className="panel-kicker">SERVICE STATUS</div><h2>Connected services</h2></div><span className="settings-icon"><Activity size={18} /></span></div><div className="service-list"><div><span><i /> API endpoint</span><code>{API_BASE_URL}</code></div><div><span><i /> Payment processing</span><small>Ready for Kashier integration</small></div><div><span><i /> Push notifications</span><small>Firebase credentials required</small></div></div></section></div></>
}
function AuthPage() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState('')
  const [disabledNotice] = useState(
    () => localStorage.getItem(ADMIN_DISABLED_MESSAGE_KEY) ?? '',
  )
  const navigate = useNavigate()
  useEffect(() => {
    localStorage.removeItem(ADMIN_DISABLED_MESSAGE_KEY)
  }, [])
  const login = useMutation({ mutationFn: () => api<{ accessToken: string }>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }), onSuccess: (data) => { localStorage.setItem('wasalny-admin-token', data.accessToken); navigate('/', { replace: true }) }, onError: (error) => setMessage(error.message) })
  return <div className="login-shell"><span className="login-mark"><Boxes size={23} /></span><div className="eyebrow">WASALNY ORDERS</div><h1>Administrator sign in</h1><p>Sign in to review captain applications and live operations.</p>{disabledNotice && <div className="error-banner login-notice" role="alert" dir="rtl"><span>{disabledNotice}</span></div>}<form className="access-form login-form" onSubmit={(event) => { event.preventDefault(); login.mutate() }}><label>Admin email<input type="email" required autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="admin@wasalny.app" /></label><label>Password<input type="password" required autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter your password" /></label><button className="button button-primary" disabled={login.isPending}>{login.isPending ? 'Signing in…' : 'Sign in'}</button>{message && <p className="form-message">{message}</p>}</form></div>
}

/**
 * Loads /admin/me once and exposes the section snapshot to every nested page.
 * The provider itself handles a missing token, an expired session and a
 * disabled administrator (including the redirect back to /login).
 */
function AdminAccessGate() {
  return <AdminAccessProvider><Outlet /></AdminAccessProvider>
}

function CommissionRefundsPage() {
  const cache = useQueryClient()
  const { canEdit } = useAdminAccess()
  const canManage = canEdit('FINANCE')
  const [status, setStatus] = useState('')
  const [actionMessage, setActionMessage] = useState('')
  const [actionError, setActionError] = useState('')
  const path = `/admin/commission-refunds?take=200${status ? `&status=${encodeURIComponent(status)}` : ''}`
  const refunds = useQuery<CommissionRefundCaseRow[], ApiError>({ queryKey: ['commission-refunds', status], queryFn: () => api<CommissionRefundCaseRow[]>(path) })

  const refundNow = useMutation({
    mutationFn: (id: string) => api(`/admin/commission-refunds/${id}/refund-now`, { method: 'POST' }),
    onSuccess: () => { setActionError(''); setActionMessage('تم استرداد العمولة الآن.'); cache.invalidateQueries({ queryKey: ['commission-refunds'] }); cache.invalidateQueries({ queryKey: ['wallets'] }) },
    onError: (e: ApiError) => { setActionMessage(''); setActionError(e.message) },
  })
  const cancelCase = useMutation({
    mutationFn: (id: string) => api(`/admin/commission-refunds/${id}/cancel`, { method: 'POST' }),
    onSuccess: () => { setActionError(''); setActionMessage('تم إلغاء حالة الاسترداد.'); cache.invalidateQueries({ queryKey: ['commission-refunds'] }) },
    onError: (e: ApiError) => { setActionMessage(''); setActionError(e.message) },
  })

  const rows = refunds.data ?? []
  const sourceLabel: Record<string, string> = { CLIENT_CANCEL: 'Client cancel', ADMIN_CANCEL: 'Admin cancel', CAPTAIN_RELEASE: 'Captain release' }
  const fmtDate = (v?: string | null) => v ? new Date(v).toLocaleString() : '—'
  const remaining = (dueAt: string) => {
    const ms = new Date(dueAt).getTime() - Date.now()
    if (ms <= 0) return 'Due now'
    const mins = Math.ceil(ms / 60000)
    if (mins < 60) return `${mins}m`
    const hrs = Math.floor(mins / 60)
    const rm = mins % 60
    return rm ? `${hrs}h ${rm}m` : `${hrs}h`
  }

  return <>
    <Heading eyebrow="FINANCE OPERATIONS" title="Commission refunds" description="Track delayed commission refunds, process them now, or cancel pending cases." />
    <QueryError error={refunds.error} retry={refunds.refetch} />
    {actionError && <div className="error-banner" role="alert"><span><strong>Action failed:</strong> {actionError}</span></div>}
    {actionMessage && <div className="success-banner" role="status">{actionMessage}</div>}
    <section className="panel table-panel">
      <div className="panel-heading table-heading">
        <div><div className="panel-kicker">REFUND CASES</div><h2>Delayed commission refunds</h2></div>
        <div className="table-tools">
          <label className="filter-select">
            <span>Status</span>
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All</option>
              {['PENDING','PROCESSING','REFUNDED','FAILED','CANCELLED'].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
        </div>
      </div>
      <div className="table-scroll"><table><thead><tr><th>ORDER</th><th>CAPTAIN</th><th>AMOUNT</th><th>SOURCE</th><th>STATUS</th><th>DUE AT</th><th>REMAINING</th><th>PROCESSED</th><th>ACTIONS</th></tr></thead><tbody>{rows.map((r) => {
        const busy = (refundNow.isPending && refundNow.variables === r.id) || (cancelCase.isPending && cancelCase.variables === r.id)
        const canAct = r.status === 'PENDING' || r.status === 'FAILED'
        return <tr key={r.id}>
          <td><strong className="mono">{r.order?.reference ?? r.orderId}</strong><small>{r.order?.status ?? '—'}</small></td>
          <td>{r.captain?.name ?? r.captainId}</td>
          <td className="amount">{money(r.amount)}</td>
          <td>{sourceLabel[r.source] ?? r.source}</td>
          <td><Status value={r.status} /></td>
          <td>{fmtDate(r.dueAt)}</td>
          <td>{r.status === 'PENDING' ? remaining(r.dueAt) : '—'}</td>
          <td>{fmtDate(r.processedAt)}</td>
          <td>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="button button-outline" disabled={!canManage || !canAct || busy} onClick={() => refundNow.mutate(r.id)}>Refund now</button>
              <button className="button button-outline" disabled={!canManage || r.status !== 'PENDING' || busy} onClick={() => cancelCase.mutate(r.id)}>Cancel</button>
            </div>
          </td>
        </tr>
      })}</tbody></table></div>
      {!refunds.error && rows.length === 0 && <div className="empty-inline">{refunds.isPending ? 'Loading...' : 'No commission refund cases.'}</div>}
    </section>
  </>
}

export default function Dashboard() {
  return <Routes>
    <Route path="/login" element={<AuthPage />} />
    <Route element={<AdminAccessGate />}>
      <Route element={<Frame />}>
        <Route index element={<Overview />} />
        <Route path="orders" element={<RequireSection section="OPERATIONS"><OrdersPage /></RequireSection>} />
        <Route path="captains" element={<RequireSection section="CAPTAINS"><CaptainsPage /></RequireSection>} />
        <Route path="captains-map" element={<RequireSection section="OPERATIONS"><Suspense fallback={<div className="panel captains-route-loading">جارٍ تحميل الخريطة…</div>}><CaptainsMapPage /></Suspense></RequireSection>} />
        <Route path="captains/:userId" element={<RequireSection section="CAPTAINS"><CaptainReviewPage /></RequireSection>} />
        <Route path="clients" element={<RequireSection section="SUPPORT"><ClientsPage /></RequireSection>} />
        <Route path="wallets" element={<RequireSection section="FINANCE"><WalletsPage /></RequireSection>} />
        <Route path="topups" element={<RequireSection section="FINANCE"><TopUpsPage /></RequireSection>} />
        <Route path="advance-requests" element={<RequireSection section="FINANCE"><AdvanceRequestsPage /></RequireSection>} />
        <Route path="commission-refunds" element={<RequireSection section="FINANCE"><CommissionRefundsPage /></RequireSection>} />
        <Route path="app-update" element={<RequireSection section="GROWTH"><AppUpdatePage /></RequireSection>} />
        <Route path="welcome-offer" element={<RequireSection section="GROWTH"><WelcomeOfferPage /></RequireSection>} />
        <Route path="referrals" element={<RequireSection section="GROWTH"><ReferralsPage /></RequireSection>} />
        <Route path="sos" element={<RequireSection section="OPERATIONS"><SosPage /></RequireSection>} />
        <Route path="support" element={<RequireSection section="SUPPORT"><SupportPage /></RequireSection>} />
        <Route path="site-leads" element={<RequireSection section="CAPTAINS"><SiteLeadsPage /></RequireSection>} />
        <Route path="site-settings" element={<RequireSection section="GROWTH"><SiteSettingsPage /></RequireSection>} />
        <Route path="reports" element={<RequireSection section="FINANCE"><ReportsPage /></RequireSection>} />
        <Route path="pricing" element={<RequireSection section="OWNER"><PricingPage /></RequireSection>} />
        <Route path="settings" element={<RequireSection section="OWNER"><SettingsPage /></RequireSection>} />
        <Route path="team" element={<RequireSection section="OWNER"><TeamPage /></RequireSection>} />
        <Route path="audit-log" element={<RequireSection section="OWNER"><AuditLogPage /></RequireSection>} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Route>
    </Route>
  </Routes>
}