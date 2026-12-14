import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Search, X } from 'lucide-react'
import {
  ADVANCE_REQUEST_FILTERS,
  advanceRequestStatusLabel,
  buildAdvanceRequestsPath,
  describeAdvanceActionError,
  type AdvanceRequestRow,
} from './advance-requests-view'
import { API_BASE_URL } from './api-config'
import { useCanEdit } from './useAdminAccess'

const CURRENCY = 'EGP'
const money = (value: unknown) => `${CURRENCY} ${Number(value ?? 0).toFixed(2)}`

class AdvanceApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const token = localStorage.getItem('wasalny-admin-token')
  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init?.headers },
    })
  } catch {
    throw new AdvanceApiError(`Cannot reach the API at ${API_BASE_URL}.`, 0)
  }
  if (response.status === 401) {
    localStorage.removeItem('wasalny-admin-token')
    if (window.location.pathname !== '/login') window.location.assign('/login')
    throw new AdvanceApiError('Your session has expired.', 401)
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { message?: unknown }
    throw new AdvanceApiError(typeof body.message === 'string' ? body.message : `Request failed (${response.status})`, response.status)
  }
  return response.json() as Promise<T>
}

/** Admin panel for captain advance requests (create/approve/reject live in the API). */
export default function AdvanceRequestsPage() {
  const cache = useQueryClient()
  const canEdit = useCanEdit('FINANCE')
  const [status, setStatus] = useState('')
  const [search, setSearch] = useState('')
  const [action, setAction] = useState<{ kind: 'approve' | 'reject'; row: AdvanceRequestRow } | null>(null)
  const [note, setNote] = useState('')
  const [reason, setReason] = useState('')
  const [message, setMessage] = useState('')
  const [actionError, setActionError] = useState('')

  const requests = useQuery<AdvanceRequestRow[], AdvanceApiError>({
    queryKey: ['advance-requests', status],
    queryFn: () => fetchJson(buildAdvanceRequestsPath(status)),
  })

  const refresh = () => {
    void cache.invalidateQueries({ queryKey: ['advance-requests'] })
    void cache.invalidateQueries({ queryKey: ['wallets'] })
    void cache.invalidateQueries({ queryKey: ['advances'] })
  }

  const approve = useMutation({
    mutationFn: (vars: { id: string; note: string }) =>
      fetchJson(`/admin/advance-requests/${vars.id}/approve`, { method: 'POST', body: JSON.stringify({ note: vars.note }) }),
    onSuccess: () => {
      setActionError('')
      setMessage('تمت الموافقة على طلب السلفة وأُضيف المبلغ إلى محفظة المندوب.')
      setAction(null)
      setNote('')
      refresh()
    },
    onError: (error: AdvanceApiError) => {
      // 409 = already reviewed, 422 = limits changed: explain in Arabic and
      // refresh so the panel shows the request's real state.
      setMessage('')
      setActionError(describeAdvanceActionError(error))
      setAction(null)
      refresh()
    },
  })

  const reject = useMutation({
    mutationFn: (vars: { id: string; reason: string }) =>
      fetchJson(`/admin/advance-requests/${vars.id}/reject`, { method: 'POST', body: JSON.stringify({ reason: vars.reason }) }),
    onSuccess: () => {
      setActionError('')
      setMessage('تم رفض طلب السلفة وأُبلغ المندوب بالسبب.')
      setAction(null)
      setReason('')
      refresh()
    },
    onError: (error: AdvanceApiError) => {
      setMessage('')
      setActionError(describeAdvanceActionError(error))
      setAction(null)
      refresh()
    },
  })

  const allRows = requests.data ?? []
  const query = search.trim().toLowerCase()
  const rows = query
    ? allRows.filter((row) =>
        (row.captain?.name ?? '').toLowerCase().includes(query)
        || (row.captain?.email ?? '').toLowerCase().includes(query)
        || row.reason.toLowerCase().includes(query))
    : allRows
  const pendingCount = allRows.filter((row) => row.status === 'PENDING').length
  const date = (value?: string | null) => (value ? new Date(value).toLocaleString() : '—')

  return <>
    <div className="page-heading">
      <div>
        <div className="eyebrow">CAPTAIN FINANCES</div>
        <h1>Advance requests</h1>
        <p>Review captain advance requests, approve within the pricing limits, or reject with a reason.</p>
      </div>
    </div>
    {requests.error && <div className="error-banner" role="alert">
      <span><strong>Data not loaded:</strong> {requests.error.message}</span>
      <button className="button button-outline" onClick={() => void requests.refetch()}>Retry</button>
    </div>}
    {actionError && <div className="error-banner" role="alert">
      <span><strong>تعذرت العملية:</strong> {actionError}</span>
      <button className="button button-outline" onClick={() => setActionError('')}>إغلاق</button>
    </div>}
    {message && <div className="success-banner" role="status">{message}</div>}

    <section className="panel table-panel">
      <div className="panel-heading table-heading">
        <div><div className="panel-kicker">REQUESTS</div><h2>Captain advance requests</h2></div>
        <div className="table-tools" style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <span className="pending-chip">{pendingCount} pending</span>
        </div>
      </div>
      <div className="table-toolbar">
        <label className="search-field">
          <Search size={16} />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search captain or reason…" aria-label="Search advance requests" />
        </label>
        <select className="table-select" aria-label="Filter advance requests by status" value={status} onChange={(event) => setStatus(event.target.value)}>
          {ADVANCE_REQUEST_FILTERS.map((filter) => <option key={filter.value} value={filter.value}>{filter.label}</option>)}
        </select>
      </div>
      <div className="table-scroll">
        <table>
          <thead><tr>
            <th>CREATED</th><th>CAPTAIN</th><th>AMOUNT</th><th>REASON</th>
            <th>WALLET BALANCE</th><th>OPEN ADVANCES</th><th>COMPLETED TRIPS</th><th>SUCCESSFUL TOP-UPS</th><th>STATUS</th><th>ACTIONS</th>
          </tr></thead>
          <tbody>{rows.map((row) => <tr key={row.id}>
            <td>{date(row.createdAt)}</td>
            <td><strong>{row.captain?.name ?? row.captainId}</strong><small>{row.captain?.email ?? '—'}</small></td>
            <td className="amount">{money(row.amount)}</td>
            <td>{row.reason}</td>
            <td className="amount">{money(row.captain?.walletBalance ?? 0)}</td>
            <td className="amount">{money(row.captain?.openAdvanceTotal ?? 0)}</td>
            <td className="amount">{row.captain?.completedTrips ?? 0}</td>
            <td className="amount">{row.captain?.successfulTopUps ?? 0}</td>
            <td><span className={`status status-${row.status.toLowerCase()}`}><i />{advanceRequestStatusLabel(row.status)}</span></td>
            <td>
              {row.status === 'PENDING' ? (
                canEdit ? (
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button className="button button-outline" disabled={approve.isPending} onClick={() => { setAction({ kind: 'approve', row }); setNote(''); setActionError(''); setMessage('') }}>موافقة</button>
                    <button className="button button-outline" disabled={reject.isPending} onClick={() => { setAction({ kind: 'reject', row }); setReason(''); setActionError(''); setMessage('') }}>رفض</button>
                  </div>
                ) : <span className="muted">عرض فقط</span>
              ) : '—'}
            </td>
          </tr>)}</tbody>
        </table>
      </div>
      {!requests.error && rows.length === 0 && <div className="empty-inline">{requests.isPending ? 'Loading...' : 'No advance requests match this filter.'}</div>}
    </section>

    {action?.kind === 'approve' && (
      <div className="modal-scrim" role="dialog" aria-modal="true" aria-label="تأكيد الموافقة على طلب السلفة">
        <div className="modal-card">
          <div className="panel-heading">
            <div><div className="panel-kicker">APPROVE REQUEST</div><h2>تأكيد الموافقة على السلفة</h2></div>
            <button className="icon-button" aria-label="Close" onClick={() => setAction(null)}><X size={16} /></button>
          </div>
          <p className="settings-copy">
            سيُضاف مبلغ <strong>{money(action.row.amount)}</strong> إلى محفظة المندوب <strong>{action.row.captain?.name ?? action.row.captainId}</strong>،
            وتُخصم تلقائيًا من الشحنات الناجحة. تُعاد فحص حدود السلفة لحظة الموافقة.
          </p>
          <label>ملاحظة (اختياري)
            <textarea className="reason-input" rows={2} value={note} onChange={(event) => setNote(event.target.value)} placeholder="مثال: تمت الموافقة بعد مراجعة الرصيد" />
          </label>
          <div className="modal-actions">
            <button className="button button-outline" onClick={() => setAction(null)}>إلغاء</button>
            <button className="button button-primary" disabled={approve.isPending} onClick={() => approve.mutate({ id: action.row.id, note: note.trim() })}>
              <Check size={15} /> {approve.isPending ? 'جارٍ التأكيد…' : 'تأكيد الموافقة'}
            </button>
          </div>
        </div>
      </div>
    )}

    {action?.kind === 'reject' && (
      <div className="modal-scrim" role="dialog" aria-modal="true" aria-label="رفض طلب السلفة">
        <div className="modal-card">
          <div className="panel-heading">
            <div><div className="panel-kicker">REJECT REQUEST</div><h2>رفض طلب السلفة</h2></div>
            <button className="icon-button" aria-label="Close" onClick={() => setAction(null)}><X size={16} /></button>
          </div>
          <p className="settings-copy">
            طلب المندوب <strong>{action.row.captain?.name ?? action.row.captainId}</strong> بمبلغ <strong>{money(action.row.amount)}</strong>.
            السبب إلزامي ويُرسل للمندوب.
          </p>
          <label>سبب الرفض (إلزامي)
            <textarea className="reason-input" rows={3} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="مثال: تجاوز إجمالي السلف المفتوحة المسموح" />
          </label>
          <div className="modal-actions">
            <button className="button button-outline" onClick={() => setAction(null)}>إلغاء</button>
            <button className="button button-primary" disabled={reject.isPending || !reason.trim()} onClick={() => reject.mutate({ id: action.row.id, reason: reason.trim() })}>
              {reject.isPending ? 'جارٍ الرفض…' : 'تأكيد الرفض'}
            </button>
          </div>
        </div>
      </div>
    )}
  </>
}
