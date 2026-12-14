import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { Check, RefreshCw, Search, Send, Undo2, X } from 'lucide-react'
import { API_BASE_URL } from './api-config'
import { useCanEdit } from './useAdminAccess'
import {
  buildSupportPath,
  supportCategoryLabel,
  supportStatusLabel,
  supportTime,
  SUPPORT_FILTERS,
  type SupportDetail,
  type SupportFilter,
  type SupportRow,
} from './support-view'

type SupportListResponse = { items: SupportRow[]; nextCursor: string | null }

class SupportApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = localStorage.getItem('wasalny-admin-token')
  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...init?.headers,
      },
    })
  } catch {
    throw new SupportApiError(`Cannot reach the API at ${API_BASE_URL}.`, 0)
  }
  if (response.status === 401) {
    localStorage.removeItem('wasalny-admin-token')
    if (window.location.pathname !== '/login') window.location.assign('/login')
    throw new SupportApiError('Your session has expired.', 401)
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: unknown }
    throw new SupportApiError(
      typeof body.message === 'string' ? body.message : `Request failed (${response.status})`,
      response.status,
    )
  }
  return response.json() as Promise<T>
}

/** Admin inbox for private client/captain support tickets. */
export default function SupportPage() {
  const cache = useQueryClient()
  const canEdit = useCanEdit('SUPPORT')
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const ticketParam = searchParams.get('ticket')
  const highlight = (location.state as { highlight?: string } | null)?.highlight
  const [filter, setFilter] = useState<SupportFilter>('ALL')
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState(ticketParam ?? highlight ?? '')
  const [reply, setReply] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const list = useQuery<SupportListResponse, SupportApiError>({
    queryKey: ['support', filter, search.trim()],
    queryFn: () => request<SupportListResponse>(buildSupportPath(filter, search)),
    refetchInterval: 20_000,
  })

  const detail = useQuery<SupportDetail, SupportApiError>({
    queryKey: ['support-ticket', selectedId],
    queryFn: () => request<SupportDetail>(`/admin/support/tickets/${selectedId}`),
    enabled: Boolean(selectedId),
    refetchInterval: 20_000,
  })

  const items = list.data?.items ?? []

  useEffect(() => {
    if (ticketParam) setSelectedId(ticketParam)
  }, [ticketParam])

  useEffect(() => {
    if (selectedId || items.length === 0) return
    setSelectedId(items[0].id)
  }, [items, selectedId])

  const refresh = () => {
    void cache.invalidateQueries({ queryKey: ['support'] })
    void cache.invalidateQueries({ queryKey: ['support-ticket'] })
    void cache.invalidateQueries({ queryKey: ['admin-notifications'] })
  }

  const sendReply = useMutation({
    mutationFn: (body: string) =>
      request(`/admin/support/tickets/${selectedId}/reply`, {
        method: 'POST',
        body: JSON.stringify({ body }),
      }),
    onSuccess: () => {
      setReply('')
      setError('')
      setMessage('Reply sent to the user.')
      refresh()
    },
    onError: (err: Error) => {
      setMessage('')
      setError(err.message)
    },
  })

  const changeStatus = useMutation({
    mutationFn: (action: 'close' | 'reopen') =>
      request(`/admin/support/tickets/${selectedId}/${action}`, { method: 'POST' }),
    onSuccess: (_data, action) => {
      setError('')
      setMessage(action === 'close' ? 'Ticket closed.' : 'Ticket reopened.')
      refresh()
    },
    onError: (err: Error) => {
      setMessage('')
      setError(err.message)
    },
  })

  const select = (id: string) => {
    setSelectedId(id)
    setReply('')
    setError('')
    setMessage('')
  }

  const submitReply = () => {
    const body = reply.trim()
    if (!body) {
      setError('Write a reply first.')
      return
    }
    if (body.length > 2000) {
      setError('Replies are limited to 2000 characters.')
      return
    }
    sendReply.mutate(body)
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">CUSTOMER CARE</div>
          <h1>Support tickets</h1>
          <p>Read private client and captain conversations, reply, and close resolved tickets.</p>
        </div>
        <div className="heading-actions">
          <span className="sync-state"><i /> Auto-refresh every 20s</span>
          <button className="button button-outline" onClick={refresh} disabled={list.isFetching}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {error && <div className="error-banner" role="alert"><span><strong>Action failed:</strong> {error}</span><button className="button button-outline" onClick={() => setError('')}>Dismiss</button></div>}
      {message && <div className="success-banner" role="status">{message}</div>}

      <section className="panel support-panel">
        <div className="panel-heading support-toolbar">
          <div className="filter-chips" role="group" aria-label="Filter support tickets">
            {SUPPORT_FILTERS.map((value) => (
              <button
                key={value}
                className={`chip${filter === value ? ' chip-active' : ''}`}
                onClick={() => { setFilter(value); setSelectedId('') }}
              >
                {value === 'ALL' ? 'All' : supportStatusLabel(value)}
              </button>
            ))}
          </div>
          <label className="support-search">
            <Search size={14} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search subject, user, email or order"
              aria-label="Search support tickets"
            />
            {search && (
              <button className="icon-button" aria-label="Clear search" onClick={() => setSearch('')}>
                <X size={14} />
              </button>
            )}
          </label>
        </div>

        <div className="support-layout">
          <div className="support-list">
            {list.error && (
              <div className="empty-inline">{list.error.message}</div>
            )}
            {!list.error && list.isPending && <div className="empty-inline">Loading tickets…</div>}
            {!list.error && !list.isPending && items.length === 0 && (
              <div className="empty-inline">No support tickets in this filter.</div>
            )}
            {items.map((row) => (
              <button
                key={row.id}
                className={`support-ticket${row.id === selectedId ? ' support-ticket-active' : ''}`}
                onClick={() => select(row.id)}
              >
                <span className="support-ticket-top">
                  <strong>{row.subject}</strong>
                  <span className="support-ticket-tags">
                    {row.initiatedByAdmin && <span className="admin-badge">بدأها الأدمن</span>}
                    <span className={`status status-${row.status.toLowerCase()}`}>
                      <i /> {supportStatusLabel(row.status)}
                    </span>
                  </span>
                </span>
                <span className="support-ticket-meta">
                  {row.user?.name ?? 'Unknown user'} · {supportCategoryLabel(row.category)} · {supportTime(row.lastActivityAt)}
                </span>
                {row.messages?.[0] && (
                  <span className="support-ticket-preview">
                    {row.messages[0].isAdmin ? 'Support: ' : ''}
                    {row.messages[0].body}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="support-conversation">
            {!selectedId && <div className="empty-inline">Select a ticket to read the conversation.</div>}
            {selectedId && detail.error && (
              <div className="empty-inline">{detail.error.message}</div>
            )}
            {selectedId && !detail.error && detail.isPending && (
              <div className="empty-inline">Loading conversation…</div>
            )}
            {detail.data && (
              <>
                <div className="support-conversation-head">
                  <div>
                    <div className="panel-kicker">{supportCategoryLabel(detail.data.category)}</div>
                    <h2>{detail.data.subject}</h2>
                    <small>
                      {detail.data.user?.name ?? 'Unknown user'}
                      {detail.data.user?.email ? ` · ${detail.data.user.email}` : ''}
                      {detail.data.order ? (
                        <>
                          {' · '}
                          <Link
                            className="text-link"
                            to={`/orders?orderId=${detail.data.order.id}`}
                          >
                            الطلب {detail.data.order.reference}
                          </Link>
                        </>
                      ) : null}
                    </small>
                  </div>
                  <div className="support-conversation-tags">
                    {(detail.data.initiatedByAdmin || detail.data.createdByAdminId) && (
                      <span className="admin-badge">بدأها الأدمن</span>
                    )}
                    <span className={`status status-${detail.data.status.toLowerCase()}`}>
                      <i /> {supportStatusLabel(detail.data.status)}
                    </span>
                  </div>
                </div>

                <div className="support-messages">
                  {detail.data.messages.map((entry) => (
                    <div
                      key={entry.id}
                      className={`support-message${entry.isAdmin ? ' support-message-admin' : ''}`}
                    >
                      <span>{entry.isAdmin ? 'Support' : entry.sender?.name ?? detail.data.user?.name ?? 'User'}</span>
                      <p>{entry.body}</p>
                      <small>{supportTime(entry.createdAt)}</small>
                    </div>
                  ))}
                </div>

                {!canEdit ? (
                  <div className="support-composer support-composer-closed">
                    <span>View only — your section access does not allow replies.</span>
                  </div>
                ) : detail.data.status === 'CLOSED' ? (
                  <div className="support-composer support-composer-closed">
                    <span>This ticket is closed. Reopen it to reply.</span>
                    <button
                      className="button button-outline"
                      disabled={changeStatus.isPending}
                      onClick={() => changeStatus.mutate('reopen')}
                    >
                      <Undo2 size={14} /> Reopen
                    </button>
                  </div>
                ) : (
                  <div className="support-composer">
                    <textarea
                      className="reason-input"
                      rows={3}
                      maxLength={2000}
                      value={reply}
                      onChange={(event) => setReply(event.target.value)}
                      placeholder="Write a reply to the user…"
                      aria-label="Reply to ticket"
                    />
                    <div className="support-composer-actions">
                      <button
                        className="button button-outline"
                        disabled={changeStatus.isPending}
                        onClick={() => changeStatus.mutate('close')}
                      >
                        <Check size={14} /> Close ticket
                      </button>
                      <button
                        className="button button-primary"
                        disabled={sendReply.isPending}
                        onClick={submitReply}
                      >
                        <Send size={14} /> {sendReply.isPending ? 'Sending…' : 'Send reply'}
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </section>
    </>
  )
}
