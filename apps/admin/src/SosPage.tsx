import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Bell, Check, MapPin, Phone, RefreshCw, Save, ShieldCheck, X } from 'lucide-react'
import { API_BASE_URL } from './api-config'
import { useCanEdit } from './useAdminAccess'
import {
  activeSosCount,
  buildSosPath,
  formatSosTime,
  newActiveIds,
  sosActionError,
  sosMapUrl,
  sosStatusLabel,
  SOS_FILTERS,
  validateEmergencyNumbers,
  type SosFilter,
  type SosListResponse,
  type SosRow,
} from './sos-view'

class SosApiError extends Error {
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
    throw new SosApiError(`Cannot reach the API at ${API_BASE_URL}.`, 0)
  }
  if (response.status === 401) {
    localStorage.removeItem('wasalny-admin-token')
    if (window.location.pathname !== '/login') window.location.assign('/login')
    throw new SosApiError('Your session has expired.', 401)
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw new SosApiError(sosActionError(response.status, body.message), response.status)
  }
  return response.json() as Promise<T>
}

let audioContext: AudioContext | null = null
let pendingSosSound = false

/** Create (or reuse) the shared audio context without throwing. */
function ensureAudioContext(): AudioContext | null {
  try {
    if (!audioContext) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctor) return null
      audioContext = new Ctor()
    }
    return audioContext
  } catch {
    return null
  }
}

/** Two short beeps on an already-unlocked context. */
function beep(context: AudioContext): void {
  try {
    const now = context.currentTime
    for (const offset of [0, 0.35]) {
      const oscillator = context.createOscillator()
      const gain = context.createGain()
      oscillator.type = 'sine'
      oscillator.frequency.setValueAtTime(880, now + offset)
      gain.gain.setValueAtTime(0.0001, now + offset)
      gain.gain.exponentialRampToValueAtTime(0.25, now + offset + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.28)
      oscillator.connect(gain).connect(context.destination)
      oscillator.start(now + offset)
      oscillator.stop(now + offset + 0.3)
    }
  } catch {
    // Sound is a bonus; the visual bell remains.
  }
}

function flushPendingSound(context: AudioContext): void {
  if (!pendingSosSound) return
  pendingSosSound = false
  beep(context)
}

/**
 * Must run inside a real user gesture (pointerdown/keydown). Browsers keep a
 * freshly created AudioContext suspended until then, so this resumes it and
 * replays an alert sound that arrived while audio was still locked.
 */
export function unlockSosAudio(): void {
  const context = ensureAudioContext()
  if (!context) return
  const ready = context.state === 'running' ? Promise.resolve() : context.resume()
  void ready
    .then(() => {
      if (context.state === 'running') flushPendingSound(context)
    })
    .catch(() => {
      // Stay silent rather than breaking the page.
    })
}

/**
 * Plays the alert immediately when audio is already unlocked. Otherwise it
 * remembers that a sound is pending so [unlockSosAudio] can replay it after
 * the admin's first interaction. The flashing banner always appears regardless.
 */
function playSosAlertSound(): void {
  const context = ensureAudioContext()
  if (!context) return
  if (context.state === 'running') {
    pendingSosSound = false
    beep(context)
    return
  }
  pendingSosSound = true
  void context
    .resume()
    .then(() => {
      if (context.state === 'running') flushPendingSound(context)
    })
    .catch(() => {
      // The visual flash is the fallback.
    })
}


type PendingAction = { id: string; kind: 'resolve' | 'false-alarm' }

export default function SosPage() {
  const canEdit = useCanEdit('OPERATIONS')
  const cache = useQueryClient()
  const [filter, setFilter] = useState<SosFilter>('ALL')
  const [flash, setFlash] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState<PendingAction | null>(null)
  const [note, setNote] = useState('')
  const [soundReady, setSoundReady] = useState(false)
  const seen = useRef<Set<string>>(new Set())

  const list = useQuery<SosListResponse, SosApiError>({
    queryKey: ['sos'],
    queryFn: () => request<SosListResponse>(buildSosPath('ALL', 100)),
    refetchInterval: 10_000,
  })

  const settings = useQuery<{ emergencyNumber1: string; emergencyNumber2: string }, SosApiError>({
    queryKey: ['sos-settings'],
    queryFn: () => request('/admin/sos/settings'),
  })

  const [number1, setNumber1] = useState('122')
  const [number2, setNumber2] = useState('123')
  const [settingsError, setSettingsError] = useState('')
  const numbersEdited = useRef(false)

  useEffect(() => {
    if (!settings.data || numbersEdited.current) return
    setNumber1(settings.data.emergencyNumber1)
    setNumber2(settings.data.emergencyNumber2)
  }, [settings.data])

  const rows = list.data?.items ?? []
  const visibleRows = filter === 'ALL' ? rows : rows.filter((row) => row.status === filter)
  const activeCount = activeSosCount(rows)

  useEffect(() => {
    if (!list.data) return
    const fresh = newActiveIds(list.data.items, seen.current)
    for (const row of list.data.items) seen.current.add(row.id)
    if (fresh.length === 0) return
    setDismissed(false)
    setFlash(true)
    playSosAlertSound()
  }, [list.data])

  useEffect(() => {
    if (!flash) return
    const timer = setTimeout(() => setFlash(false), 12_000)
    return () => clearTimeout(timer)
  }, [flash])

  // Browsers suspend AudioContext until a real gesture. Arm the shared context
  // on the first interaction and replay any alert sound that was pending.
  useEffect(() => {
    const unlock = () => {
      setSoundReady(true)
      unlockSosAudio()
    }
    window.addEventListener('pointerdown', unlock, { once: true })
    window.addEventListener('keydown', unlock, { once: true })
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
  }, [])

  const saveSettings = useMutation({
    mutationFn: () =>
      request('/admin/sos/settings', {
        method: 'PATCH',
        body: JSON.stringify({ emergencyNumber1: number1.trim(), emergencyNumber2: number2.trim() }),
      }),
    onSuccess: () => {
      setSettingsError('')
      setError('')
      setMessage('Emergency numbers saved.')
      cache.invalidateQueries({ queryKey: ['sos-settings'] })
    },
    onError: (err: Error) => {
      setMessage('')
      setSettingsError(err.message)
    },
  })

  const act = useMutation({
    mutationFn: (input: { id: string; kind: 'acknowledge' | 'resolve' | 'false-alarm'; note?: string }) =>
      request(`/admin/sos/${input.id}/${input.kind}`, {
        method: 'POST',
        body: JSON.stringify({ note: input.note ?? '' }),
      }),
    onSuccess: (_data, input) => {
      setError('')
      setMessage(
        input.kind === 'acknowledge'
          ? 'Alert acknowledged.'
          : input.kind === 'resolve'
            ? 'Alert resolved.'
            : 'Alert marked as a false alarm.',
      )
      setPending(null)
      setNote('')
      cache.invalidateQueries({ queryKey: ['sos'] })
    },
    onError: (err: Error) => {
      setMessage('')
      setError(err.message)
      setPending(null)
    },
  })

  const saveNumbers = () => {
    const validation = validateEmergencyNumbers(number1, number2)
    if (validation) {
      setSettingsError(validation)
      return
    }
    setSettingsError('')
    saveSettings.mutate()
  }

  const submitPending = () => {
    if (!pending) return
    act.mutate({ id: pending.id, kind: pending.kind, note: note.trim() || undefined })
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">EMERGENCY RESPONSE</div>
          <h1>SOS alerts</h1>
          <p>Live captain emergencies, with acknowledge, resolve and false-alarm actions.</p>
        </div>
        <div className="heading-actions">
          <span className="sync-state"><i /> Auto-refresh every 10s</span>
          <button className="button button-outline" onClick={() => list.refetch()} disabled={list.isFetching}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {(flash || (activeCount > 0 && !dismissed)) && (
        <div className={`sos-alert-banner${flash ? ' sos-alert-flash' : ''}`} role="alert">
          <span className="sos-bell"><Bell size={20} /></span>
          <span>
            <strong>{activeCount} active SOS alert{activeCount === 1 ? '' : 's'}</strong>
            <small>
              Open the newest alert below and call the captain now.
              {!soundReady && ' Click anywhere to enable the alert sound.'}
            </small>
          </span>
          <button className="icon-button" aria-label="Dismiss alert banner" onClick={() => { setFlash(false); setDismissed(true) }}>
            <X size={16} />
          </button>
        </div>
      )}

      {error && <div className="error-banner" role="alert"><span><strong>Action failed:</strong> {error}</span></div>}
      {message && <div className="success-banner" role="status">{message}</div>}

      <section className="panel settings-panel sos-settings-panel">
        <div className="panel-heading">
          <div><div className="panel-kicker">EMERGENCY NUMBERS</div><h2>Numbers shown inside the captain app</h2></div>
          <span className="settings-icon"><ShieldCheck size={18} /></span>
        </div>
        <p className="settings-copy">
          The app uses these for the direct-call buttons. It falls back to its built-in 122/123 defaults
          when this settings call fails, so the numbers must stay short and dialable.
        </p>
        <div className="field-grid sos-number-grid">
          <label>Emergency number 1
            <input value={number1} disabled={!canEdit} inputMode="numeric" onChange={(event) => { numbersEdited.current = true; setSettingsError(''); setNumber1(event.target.value) }} placeholder="122" />
          </label>
          <label>Emergency number 2
            <input value={number2} disabled={!canEdit} inputMode="numeric" onChange={(event) => { numbersEdited.current = true; setSettingsError(''); setNumber2(event.target.value) }} placeholder="123" />
          </label>
        </div>
        {settingsError && <p className="field-error" role="alert">{settingsError}</p>}
        <div className="settings-save">
          <span>Digits only, 2-15 characters.</span>
          <button className="button button-primary" onClick={saveNumbers} disabled={!canEdit || saveSettings.isPending}>
            <Save size={15} /> {saveSettings.isPending ? 'Saving…' : 'Save numbers'}
          </button>
        </div>
      </section>

      <section className="panel table-panel">
        <div className="panel-heading table-heading">
          <div><div className="panel-kicker">LIVE QUEUE</div><h2>Alerts ({visibleRows.length})</h2></div>
          <div className="filter-chips" role="group" aria-label="Filter SOS alerts">
            {SOS_FILTERS.map((value) => (
              <button
                key={value}
                className={`chip${filter === value ? ' chip-active' : ''}`}
                onClick={() => setFilter(value)}
              >
                {value === 'ALL' ? 'All' : sosStatusLabel(value)}
              </button>
            ))}
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead><tr>
              <th>TIME</th><th>CAPTAIN</th><th>PHONE</th><th>ORDER</th><th>LOCATION</th><th>STATUS</th><th>ACTIONS</th>
            </tr></thead>
            <tbody>
              {visibleRows.map((row) => (
                <SosRowView
                  key={row.id}
                  row={row}
                  busy={act.isPending}
                  canEdit={canEdit}
                  onAcknowledge={() => act.mutate({ id: row.id, kind: 'acknowledge' })}
                  onResolve={() => { setNote(''); setPending({ id: row.id, kind: 'resolve' }) }}
                  onFalseAlarm={() => { setNote(''); setPending({ id: row.id, kind: 'false-alarm' }) }}
                />
              ))}
            </tbody>
          </table>
        </div>
        {list.error && <div className="empty-inline">{list.error.message}</div>}
        {!list.error && !list.isPending && visibleRows.length === 0 && (
          <div className="empty-inline">No SOS alerts in this filter.</div>
        )}
      </section>

      {pending && (
        <div className="modal-scrim" role="dialog" aria-modal="true">
          <div className="modal-card">
            <div className="panel-heading">
              <div>
                <div className="panel-kicker">{pending.kind === 'resolve' ? 'RESOLVE' : 'FALSE ALARM'}</div>
                <h2>{pending.kind === 'resolve' ? 'Close this SOS alert?' : 'Mark as a false alarm?'}</h2>
              </div>
              <button className="icon-button" aria-label="Close" onClick={() => setPending(null)}><X size={16} /></button>
            </div>
            <p className="settings-copy">
              {pending.kind === 'resolve'
                ? 'Add a short note so the team knows how the emergency was handled.'
                : 'This records that no emergency was present. The captain stays able to raise a new alert.'}
            </p>
            <label>Resolution note
              <textarea
                className="reason-input"
                rows={3}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder={pending.kind === 'resolve' ? 'Captain reached safely…' : 'Accidental press…'}
              />
            </label>
            <div className="modal-actions">
              <button className="button button-outline" onClick={() => setPending(null)}>Cancel</button>
              <button className="button button-primary" disabled={act.isPending} onClick={submitPending}>
                <Check size={15} /> {act.isPending ? 'Saving…' : pending.kind === 'resolve' ? 'Resolve alert' : 'Mark false alarm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

function SosRowView({
  row,
  busy,
  canEdit,
  onAcknowledge,
  onResolve,
  onFalseAlarm,
}: {
  row: SosRow
  busy: boolean
  canEdit: boolean
  onAcknowledge: () => void
  onResolve: () => void
  onFalseAlarm: () => void
}) {
  const map = sosMapUrl(row.latitude, row.longitude)
  const phone = row.user?.phone?.trim() ?? ''
  const isOpen = row.status === 'ACTIVE' || row.status === 'ACKNOWLEDGED'
  return (
    <tr className={row.status === 'ACTIVE' ? 'sos-row-active' : undefined}>
      <td>
        <strong>{formatSosTime(row.createdAt)}</strong>
        {row.acknowledgedAt && <small>Acknowledged {formatSosTime(row.acknowledgedAt)}</small>}
      </td>
      <td>
        <strong>{row.user?.name ?? 'Unknown captain'}</strong>
        <small>{row.user?.id ?? row.id}</small>
      </td>
      <td>
        {phone ? <a className="text-link" href={`tel:${phone}`}><Phone size={13} /> {phone}</a> : <span className="muted">No phone</span>}
      </td>
      <td>
        {row.order ? <><strong className="mono">{row.order.reference}</strong><small>{row.order.status}</small></> : <span className="muted">No active order</span>}
      </td>
      <td>
        {map ? <a className="text-link" href={map} target="_blank" rel="noreferrer"><MapPin size={13} /> Open map</a> : <span className="muted">No GPS fix</span>}
        {row.accuracy != null && <small>±{Math.round(row.accuracy)} m</small>}
      </td>
      <td>
        <span className={`status status-${row.status.toLowerCase()}`}>
          <i /> {sosStatusLabel(row.status)}
        </span>
        {row.resolutionNote && <small>{row.resolutionNote}</small>}
      </td>
      <td>
        {isOpen ? (
          canEdit ? (
            <div className="inline-actions sos-actions">
              {row.status === 'ACTIVE' && (
                <button className="button button-outline sos-small-button" disabled={busy} onClick={onAcknowledge}>
                  <Check size={13} /> Acknowledge
                </button>
              )}
              <button className="button button-primary sos-small-button" disabled={busy} onClick={onResolve}>
                <ShieldCheck size={13} /> Resolve
              </button>
              <button className="text-action" disabled={busy} onClick={onFalseAlarm}>
                <AlertTriangle size={13} /> False alarm
              </button>
            </div>
          ) : (
            <span className="muted">View only</span>
          )
        ) : (
          <span className="muted">{row.resolvedAt ? formatSosTime(row.resolvedAt) : 'Closed'}</span>
        )}
      </td>
    </tr>
  )
}
