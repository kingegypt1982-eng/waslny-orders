import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Download, MessageCircle, Phone, Search, Trash2, X } from 'lucide-react'
import {
  buildLeadsPath,
  describeLeadError,
  downloadLeadsCsv,
  LEAD_STATUSES,
  LEAD_TYPES,
  leadStatusLabel,
  leadTypeLabel,
  siteApi,
  telHref,
  whatsappHref,
  type SiteApiError,
  type SiteLead,
  type SiteLeadStatus,
  type SiteLeadsResponse,
} from './site-admin-api'

const PAGE_SIZE = 25

const fmtDate = (value: string) =>
  new Date(value).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })

function LeadStatusBadge({ status }: { status: string }) {
  return <span className={`status status-${status.toLowerCase()}`}><i />{leadStatusLabel(status)}</span>
}

export default function SiteLeadsPage() {
  const cache = useQueryClient()
  const [type, setType] = useState('')
  const [status, setStatus] = useState('')
  const [search, setSearch] = useState('')
  const [skip, setSkip] = useState(0)
  const [editing, setEditing] = useState<SiteLead | null>(null)
  const [editStatus, setEditStatus] = useState<SiteLeadStatus>('NEW')
  const [editNote, setEditNote] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [exporting, setExporting] = useState(false)

  const filters = {
    type: type || undefined,
    status: status || undefined,
    search: search.trim() || undefined,
  }
  const leads = useQuery<SiteLeadsResponse, SiteApiError>({
    queryKey: ['site-leads', filters.type, filters.status, filters.search, skip],
    queryFn: () => siteApi<SiteLeadsResponse>(buildLeadsPath({ ...filters, skip, take: PAGE_SIZE })),
  })

  const refresh = () => {
    void cache.invalidateQueries({ queryKey: ['site-leads'] })
  }

  const update = useMutation({
    mutationFn: (vars: { id: string; status?: SiteLeadStatus; adminNote?: string | null }) =>
      siteApi<SiteLead>(`/admin/leads/${vars.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...(vars.status ? { status: vars.status } : {}),
          ...(vars.adminNote !== undefined ? { adminNote: vars.adminNote } : {}),
        }),
      }),
    onSuccess: () => {
      setError('')
      setMessage('تم تحديث طلب التسجيل.')
      setEditing(null)
      refresh()
    },
    onError: (err: unknown) => {
      setMessage('')
      setError(describeLeadError(err))
    },
  })

  const remove = useMutation({
    mutationFn: (id: string) =>
      siteApi<{ deleted: true }>(`/admin/leads/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setError('')
      setMessage('تم حذف الطلب نهائيًا.')
      refresh()
    },
    onError: (err: unknown) => {
      setMessage('')
      setError(describeLeadError(err))
    },
  })

  const openEditor = (lead: SiteLead) => {
    setError('')
    setMessage('')
    setEditing(lead)
    setEditStatus(lead.status)
    setEditNote(lead.adminNote ?? '')
  }

  const exportCsv = async () => {
    setExporting(true)
    setError('')
    try {
      await downloadLeadsCsv(filters)
    } catch (err) {
      setMessage('')
      setError(describeLeadError(err))
    } finally {
      setExporting(false)
    }
  }

  const rows = leads.data?.items ?? []
  const total = leads.data?.total ?? 0
  const pageEnd = Math.min(skip + PAGE_SIZE, total)

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">PUBLIC WEBSITE</div>
          <h1>Registration leads</h1>
          <p>Client and courier requests submitted from the website. Contact them, track the status, or delete on request.</p>
        </div>
        <button className="button button-outline" onClick={exportCsv} disabled={exporting}>
          <Download size={15} /> {exporting ? 'Exporting…' : 'Export CSV'}
        </button>
      </div>

      <div className="formula-note" dir="rtl">
        <span>بيانات شخصية حساسة</span>
        <strong>هذه الطلبات تحتوي على أسماء وأرقام هواتف. تظهر للأدمن فقط، ولا تشاركها خارج فريق التشغيل.</strong>
      </div>

      {leads.error && (
        <div className="error-banner" role="alert">
          <span><strong>Data not loaded:</strong> {leads.error.message}</span>
          <button className="button button-outline" onClick={() => leads.refetch()}>Retry</button>
        </div>
      )}
      {error && <div className="error-banner" role="alert"><span><strong>Action failed:</strong> {error}</span></div>}
      {message && <div className="success-banner" role="status">{message}</div>}

      <section className="panel table-panel">
        <div className="panel-heading table-heading">
          <div><div className="panel-kicker">SUBMISSIONS</div><h2>{total.toLocaleString()} leads</h2></div>
          <div className="table-tools" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <label className="search-field">
              <Search size={16} />
              <input
                value={search}
                onChange={(event) => { setSearch(event.target.value); setSkip(0) }}
                placeholder="Search name or phone"
                aria-label="Search leads by name or phone"
              />
            </label>
            <select
              className="table-select"
              aria-label="Filter by lead type"
              value={type}
              onChange={(event) => { setType(event.target.value); setSkip(0) }}
            >
              <option value="">All types</option>
              {LEAD_TYPES.map((value) => <option key={value} value={value}>{leadTypeLabel(value)}</option>)}
            </select>
            <select
              className="table-select"
              aria-label="Filter by lead status"
              value={status}
              onChange={(event) => { setStatus(event.target.value); setSkip(0) }}
            >
              <option value="">All statuses</option>
              {LEAD_STATUSES.map((value) => <option key={value} value={value}>{leadStatusLabel(value)}</option>)}
            </select>
          </div>
        </div>

        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>NAME</th>
                <th>PHONE</th>
                <th>CITY / VEHICLE</th>
                <th>NOTES</th>
                <th>STATUS</th>
                <th>ADMIN NOTE</th>
                <th>CREATED</th>
                <th>ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((lead) => {
                const busy = (update.isPending && update.variables?.id === lead.id)
                  || (remove.isPending && remove.variables === lead.id)
                return (
                  <tr key={lead.id}>
                    <td>
                      <strong>{lead.name}</strong>
                      <small>{leadTypeLabel(lead.type)}</small>
                    </td>
                    <td>
                      <a className="text-link" href={telHref(lead.phone)} dir="ltr">{lead.phone}</a>
                      <div className="inline-actions" style={{ marginTop: 4 }}>
                        <a className="mini-action approve" href={telHref(lead.phone)} title="Call" aria-label={`Call ${lead.name}`}><Phone size={13} /></a>
                        <a className="mini-action approve" href={whatsappHref(lead.phone)} target="_blank" rel="noreferrer" title="WhatsApp" aria-label={`WhatsApp ${lead.name}`}><MessageCircle size={13} /></a>
                      </div>
                    </td>
                    <td>
                      {lead.city}
                      <small>{lead.vehicleType ?? (lead.type === 'COURIER' ? 'Vehicle not set' : '—')}</small>
                    </td>
                    <td title={lead.notes ?? ''}>{lead.notes ? (lead.notes.length > 44 ? `${lead.notes.slice(0, 44)}…` : lead.notes) : <span className="muted">—</span>}</td>
                    <td>
                      <select
                        className="table-select"
                        aria-label={`Status for ${lead.name}`}
                        value={lead.status}
                        disabled={busy}
                        onChange={(event) => update.mutate({ id: lead.id, status: event.target.value as SiteLeadStatus })}
                      >
                        {LEAD_STATUSES.map((value) => <option key={value} value={value}>{leadStatusLabel(value)}</option>)}
                      </select>
                      <div style={{ marginTop: 4 }}><LeadStatusBadge status={lead.status} /></div>
                    </td>
                    <td title={lead.adminNote ?? ''}>
                      {lead.adminNote
                        ? <button className="text-link" onClick={() => openEditor(lead)}>{lead.adminNote.length > 30 ? `${lead.adminNote.slice(0, 30)}…` : lead.adminNote}</button>
                        : <button className="text-link" onClick={() => openEditor(lead)}>Add note</button>}
                    </td>
                    <td>{fmtDate(lead.createdAt)}</td>
                    <td>
                      <div className="inline-actions">
                        <button className="button button-outline" disabled={busy} onClick={() => openEditor(lead)}>Edit</button>
                        <button
                          className="mini-action reject"
                          aria-label={`Delete ${lead.name}`}
                          title="Delete permanently"
                          disabled={busy}
                          onClick={() => {
                            if (window.confirm(`حذف طلب ${lead.name} نهائيًا؟ لا يمكن التراجع.`)) remove.mutate(lead.id)
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {!leads.error && rows.length === 0 && (
          <div className="empty-inline">{leads.isPending ? 'Loading…' : 'No registration leads match these filters.'}</div>
        )}
        <div className="table-toolbar">
          <span className="muted">
            {total === 0 ? 'No results' : `Showing ${skip + 1}–${pageEnd} of ${total}`}
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="button button-outline" disabled={skip === 0 || leads.isFetching} onClick={() => setSkip(Math.max(0, skip - PAGE_SIZE))}>Previous</button>
            <button className="button button-outline" disabled={pageEnd >= total || leads.isFetching} onClick={() => setSkip(skip + PAGE_SIZE)}>Next</button>
          </div>
        </div>
      </section>

      {editing && (
        <div className="modal-scrim" role="dialog" aria-modal="true" aria-label="Edit lead">
          <div className="modal-card">
            <div className="panel-heading">
              <div><div className="panel-kicker">LEAD · {leadTypeLabel(editing.type)}</div><h2>{editing.name}</h2></div>
              <button className="icon-button" aria-label="Close" onClick={() => setEditing(null)}><X size={16} /></button>
            </div>
            <p className="settings-copy" dir="ltr">{editing.phone} · {editing.city}</p>
            {editing.notes && <p className="settings-copy">Notes from the visitor: {editing.notes}</p>}
            <div className="field-grid">
              <label>
                Status
                <select className="table-select" value={editStatus} onChange={(event) => setEditStatus(event.target.value as SiteLeadStatus)}>
                  {LEAD_STATUSES.map((value) => <option key={value} value={value}>{leadStatusLabel(value)}</option>)}
                </select>
              </label>
            </div>
            <label>
              Admin note (internal)
              <textarea
                className="reason-input"
                rows={3}
                maxLength={1000}
                value={editNote}
                onChange={(event) => setEditNote(event.target.value)}
                placeholder="What happened with this lead?"
              />
            </label>
            <div className="modal-actions">
              <button className="button button-outline" onClick={() => setEditing(null)}>Cancel</button>
              <button
                className="button button-primary"
                disabled={update.isPending}
                onClick={() => update.mutate({ id: editing.id, status: editStatus, adminNote: editNote.trim() || null })}
              >
                <Check size={15} /> {update.isPending ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
