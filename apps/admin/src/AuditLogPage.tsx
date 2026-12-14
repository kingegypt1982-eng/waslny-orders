import { useMemo, useState } from 'react'
import { useInfiniteQuery, useQuery, type InfiniteData } from '@tanstack/react-query'
import { Filter, History, RotateCcw } from 'lucide-react'
import { ApiError, api } from './api-client'
import { adminErrorText } from './admin-access'

type AuditOutcome = 'SUCCESS' | 'DENIED' | 'FAILED'

type AuditEntry = {
  id: string
  adminId: string | null
  method: string
  route: string
  targetId: string | null
  statusCode: number
  outcome: AuditOutcome
  bodySummary: unknown
  ip: string | null
  userAgent: string | null
  createdAt: string
}

type AuditPage = { items: AuditEntry[]; nextCursor: string | null }
type TeamResponse = { items: { userId: string; name: string; email: string }[] }

const OUTCOME_LABELS: Record<AuditOutcome, string> = {
  SUCCESS: 'Success',
  DENIED: 'Denied',
  FAILED: 'Failed',
}

const fmtDate = (value: string) => new Date(value).toLocaleString('en-GB')

function toIso(value: string): string | undefined {
  if (!value) return undefined
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
}

function bodyPreview(body: unknown): string {
  if (body === null || body === undefined) return ''
  if (typeof body === 'string') return body
  try {
    return JSON.stringify(body)
  } catch {
    return String(body)
  }
}

export default function AuditLogPage() {
  const [adminId, setAdminId] = useState('')
  const [outcome, setOutcome] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  const admins = useQuery<TeamResponse, ApiError>({
    queryKey: ['admin-admins'],
    queryFn: () => api<TeamResponse>('/admin/admins'),
  })
  const names = useMemo(
    () => new Map((admins.data?.items ?? []).map((admin) => [admin.userId, admin.name])),
    [admins.data],
  )

  const filters = { adminId, outcome, from, to }
  const audit = useInfiniteQuery<AuditPage, ApiError, InfiniteData<AuditPage>, readonly unknown[], string>({
    queryKey: ['admin-audit', filters],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '50' })
      if (adminId) params.set('adminId', adminId)
      if (outcome) params.set('outcome', outcome)
      const fromIso = toIso(from)
      const toIsoValue = toIso(to)
      if (fromIso) params.set('from', fromIso)
      if (toIsoValue) params.set('to', toIsoValue)
      if (pageParam) params.set('cursor', pageParam)
      return api<AuditPage>(`/admin/audit-log?${params.toString()}`)
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })

  const rows = audit.data?.pages.flatMap((page) => page.items) ?? []
  const hasFilters = Boolean(adminId || outcome || from || to)

  const clearFilters = () => {
    setAdminId('')
    setOutcome('')
    setFrom('')
    setTo('')
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">SECURITY</div>
          <h1>Audit log</h1>
          <p>Every write made through the admin API, with who did it and whether it succeeded.</p>
        </div>
        <div className="heading-actions">
          <span className="sync-state"><i /> Owner-only history</span>
        </div>
      </div>

      {audit.error && (
        <div className="error-banner" role="alert">
          <span><strong>Data not loaded:</strong> {adminErrorText(audit.error.code, audit.error.status)}</span>
          <button className="button button-outline" onClick={() => audit.refetch()}>Retry</button>
        </div>
      )}

      <section className="panel table-panel">
        <div className="panel-heading table-heading">
          <div>
            <div className="panel-kicker">AUDIT ENTRIES</div>
            <h2>{rows.length} record{rows.length === 1 ? '' : 's'} loaded</h2>
          </div>
          <div className="audit-filters">
            <label className="filter-select">
              <span>Admin</span>
              <select aria-label="Filter by admin" value={adminId} onChange={(event) => setAdminId(event.target.value)}>
                <option value="">All admins</option>
                {(admins.data?.items ?? []).map((admin) => (
                  <option key={admin.userId} value={admin.userId}>{admin.name}</option>
                ))}
              </select>
            </label>
            <label className="filter-select">
              <span>Outcome</span>
              <select aria-label="Filter by outcome" value={outcome} onChange={(event) => setOutcome(event.target.value)}>
                <option value="">All</option>
                <option value="SUCCESS">Success</option>
                <option value="DENIED">Denied</option>
                <option value="FAILED">Failed</option>
              </select>
            </label>
            <label className="filter-select">
              <span>From</span>
              <input aria-label="Filter from date" type="datetime-local" value={from} onChange={(event) => setFrom(event.target.value)} />
            </label>
            <label className="filter-select">
              <span>To</span>
              <input aria-label="Filter to date" type="datetime-local" value={to} onChange={(event) => setTo(event.target.value)} />
            </label>
            {hasFilters && (
              <button className="button button-outline" onClick={clearFilters}>
                <RotateCcw size={13} /> Clear
              </button>
            )}
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>TIME</th>
                <th>ADMIN</th>
                <th>REQUEST</th>
                <th>TARGET</th>
                <th>STATUS</th>
                <th>OUTCOME</th>
                <th>IP</th>
                <th>BODY</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((entry) => {
                const body = bodyPreview(entry.bodySummary)
                return (
                  <tr key={entry.id}>
                    <td><strong>{fmtDate(entry.createdAt)}</strong></td>
                    <td>{entry.adminId ? names.get(entry.adminId) ?? `Admin ${entry.adminId.slice(0, 6)}` : <span className="muted">System</span>}</td>
                    <td><strong className="mono">{entry.method}</strong> <span className="mono">{entry.route}</span></td>
                    <td>{entry.targetId ? <span className="mono">{entry.targetId}</span> : <span className="muted">—</span>}</td>
                    <td>{entry.statusCode}</td>
                    <td>
                      <span className={`status status-${entry.outcome.toLowerCase()}`}>
                        <i /> {OUTCOME_LABELS[entry.outcome]}
                      </span>
                    </td>
                    <td>{entry.ip ?? '—'}</td>
                    <td title={body || undefined}>
                      {body ? <code className="audit-body">{body}</code> : <span className="muted">—</span>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {!audit.error && rows.length === 0 && (
          <div className="empty-inline">
            {audit.isPending ? 'Loading…' : hasFilters ? 'No audit entries match these filters.' : 'No audit entries yet.'}
          </div>
        )}
        <div className="audit-load">
          <span><History size={13} /> Newest first, 50 per page. Read-only history.</span>
          {audit.hasNextPage ? (
            <button
              className="button button-outline"
              disabled={audit.isFetchingNextPage}
              onClick={() => audit.fetchNextPage()}
            >
              <Filter size={13} /> {audit.isFetchingNextPage ? 'Loading…' : 'Load older entries'}
            </button>
          ) : (
            <span>End of history.</span>
          )}
        </div>
      </section>
    </>
  )
}
