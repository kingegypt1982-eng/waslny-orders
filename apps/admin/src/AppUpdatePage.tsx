import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Download, Send, Smartphone, X } from 'lucide-react'
import { API_BASE_URL } from './api-config'
import { useCanEdit } from './useAdminAccess'
import {
  broadcastConfirmText,
  cooldownText,
  compareVersions,
  formFromSettings,
  isHttpsUrl,
  needsMinimumConfirmation,
  type AppUpdateForm,
  type AppUpdateOverview,
} from './app-update-view'

class AppUpdateApiError extends Error {}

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
    throw new AppUpdateApiError(`Cannot reach the API at ${API_BASE_URL}.`)
  }
  if (response.status === 401) {
    localStorage.removeItem('wasalny-admin-token')
    if (window.location.pathname !== '/login') window.location.assign('/login')
    throw new AppUpdateApiError('Your session has expired.')
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw new AppUpdateApiError(body.message ?? `Request failed (${response.status})`)
  }
  return response.json() as Promise<T>
}

const fmtDate = (value?: string | null) => (value ? new Date(value).toLocaleString() : '—')

export default function AppUpdatePage() {
  const cache = useQueryClient()
  const canEdit = useCanEdit('GROWTH')
  const overview = useQuery<AppUpdateOverview, AppUpdateApiError>({
    queryKey: ['app-update'],
    queryFn: () => request<AppUpdateOverview>('/admin/app-update'),
  })
  const [form, setForm] = useState<AppUpdateForm>(() => formFromSettings())
  const [fieldError, setFieldError] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [confirmMinimum, setConfirmMinimum] = useState(false)
  const [confirmBroadcast, setConfirmBroadcast] = useState(false)

  useEffect(() => {
    if (overview.data) setForm(formFromSettings(overview.data.settings))
  }, [overview.data])

  const save = useMutation({
    mutationFn: (payload: AppUpdateForm) =>
      request('/admin/app-update', {
        method: 'PATCH',
        body: JSON.stringify({
          latestVersion: payload.latestVersion,
          minimumVersion: payload.minimumVersion,
          downloadUrl: payload.downloadUrl || null,
          releaseNotes: payload.releaseNotes || null,
        }),
      }),
    onSuccess: () => {
      setError('')
      setMessage('Update settings saved.')
      cache.invalidateQueries({ queryKey: ['app-update'] })
    },
    onError: (err: Error) => {
      setMessage('')
      setError(err.message)
    },
  })

  const broadcast = useMutation({
    mutationFn: () => request('/admin/app-update/broadcast', { method: 'POST' }),
    onSuccess: (result: unknown) => {
      const row = result as { broadcast?: { successCount?: number; failureCount?: number } }
      setError('')
      setMessage(
        `Broadcast sent. Push succeeded on ${row.broadcast?.successCount ?? 0} device(s)` +
          ` and failed on ${row.broadcast?.failureCount ?? 0}.`,
      )
      setConfirmBroadcast(false)
      cache.invalidateQueries({ queryKey: ['app-update'] })
    },
    onError: (err: Error) => {
      setMessage('')
      setError(err.message)
      setConfirmBroadcast(false)
    },
  })

  const change = (key: keyof AppUpdateForm, value: string) => {
    setFieldError('')
    setMessage('')
    setForm((current) => ({ ...current, [key]: value }))
  }

  const submit = () => {
    const latestVersion = form.latestVersion.trim()
    const minimumVersion = form.minimumVersion.trim()
    if (!latestVersion || !minimumVersion) {
      setFieldError('Both version fields are required.')
      return
    }
    if (compareVersions(minimumVersion, latestVersion) > 0) {
      setFieldError('Minimum version cannot be greater than the latest version.')
      return
    }
    if (form.downloadUrl.trim() && !isHttpsUrl(form.downloadUrl)) {
      setFieldError('The download URL must be a valid HTTPS link.')
      return
    }
    setFieldError('')
    const payload = {
      latestVersion,
      minimumVersion,
      downloadUrl: form.downloadUrl.trim(),
      releaseNotes: form.releaseNotes.trim(),
    }
    if (needsMinimumConfirmation(overview.data?.settings.minimumVersion ?? '', minimumVersion)) {
      setConfirmMinimum(true)
      return
    }
    save.mutate(payload)
  }

  const audience = overview.data?.audience
  const cooldown = overview.data?.cooldown.secondsRemaining ?? 0
  const broadcasts = overview.data?.broadcasts ?? []
  const canBroadcast =
    !broadcast.isPending &&
    cooldown <= 0 &&
    Boolean(overview.data?.settings.downloadUrl) &&
    (audience?.activeCaptains ?? 0) > 0

  return <>
    <div className="page-heading">
      <div>
        <div className="eyebrow">MOBILE RELEASE</div>
        <h1>App update</h1>
        <p>Publish a new captain-app version, then notify every active captain.</p>
      </div>
    </div>

    <QueryErrorLike error={overview.error} retry={() => overview.refetch()} />
    {error && <div className="error-banner" role="alert"><span><strong>Action failed:</strong> {error}</span></div>}
    {message && <div className="success-banner" role="status">{message}</div>}

    <div className="settings-grid">
      <section className="panel settings-panel">
        <div className="panel-heading">
          <div><div className="panel-kicker">RELEASE METADATA</div><h2>Version &amp; download link</h2></div>
          <span className="settings-icon"><Smartphone size={18} /></span>
        </div>
        <p className="settings-copy">
          GET /app/version reads these values. Only HTTPS links on the server&apos;s allowlist are accepted.
        </p>
        <div className="field-grid">
          <label>Latest version
            <input value={form.latestVersion} disabled={!canEdit} onChange={(event) => change('latestVersion', event.target.value)} placeholder="1.0.3" />
          </label>
          <label>Minimum forced version
            <input value={form.minimumVersion} disabled={!canEdit} onChange={(event) => change('minimumVersion', event.target.value)} placeholder="1.0.0" />
          </label>
          <label className="field-wide">Download URL (HTTPS)
            <input value={form.downloadUrl} disabled={!canEdit} onChange={(event) => change('downloadUrl', event.target.value)} placeholder="https://files.supabase.co/app-release.apk" />
          </label>
        </div>
        <label>Release notes
          <textarea className="reason-input" rows={4} value={form.releaseNotes} disabled={!canEdit} onChange={(event) => change('releaseNotes', event.target.value)} placeholder="What changed in this release?" />
        </label>
        {fieldError && <p className="field-error" role="alert">{fieldError}</p>}
        <div className="settings-save">
          <span>Captain apps below the minimum version see a non-dismissible update dialog.</span>
          <button className="button button-primary" onClick={submit} disabled={!canEdit || save.isPending}>
            <Check size={15} /> {save.isPending ? 'Saving…' : 'Save settings'}
          </button>
        </div>
      </section>

      <section className="panel settings-panel">
        <div className="panel-heading">
          <div><div className="panel-kicker">AUDIENCE</div><h2>Who receives this broadcast?</h2></div>
          <span className="settings-icon"><Send size={18} /></span>
        </div>
        <div className="detail-grid">
          <div className="detail-item"><span>Active captains</span><strong>{audience?.activeCaptains ?? 0}</strong></div>
          <div className="detail-item"><span>Captains with a device token</span><strong>{audience?.captainsWithTokens ?? 0}</strong></div>
          <div className="detail-item"><span>Registered devices</span><strong>{audience?.deviceTokens ?? 0}</strong></div>
          <div className="detail-item"><span>Next broadcast</span><strong>{cooldownText(cooldown)}</strong></div>
        </div>
        <p className="settings-copy">
          Every active captain gets an in-app notification. Push is sent in batches of 500 devices to those with a valid token.
        </p>
        <button
          className="button button-primary"
          disabled={!canEdit || !canBroadcast}
          onClick={() => setConfirmBroadcast(true)}
        >
          <Send size={15} /> {broadcast.isPending ? 'Sending…' : 'Send update notification'}
        </button>
        {!overview.data?.settings.downloadUrl && <p className="settings-copy">Save a valid download URL before broadcasting.</p>}
      </section>
    </div>

    <section className="panel table-panel">
      <div className="panel-heading table-heading">
        <div><div className="panel-kicker">AUDIT LOG</div><h2>Broadcast history</h2></div>
      </div>
      <div className="table-scroll">
        <table>
          <thead><tr>
            <th>SENT</th><th>VERSION</th><th>CAPTAINS (IN-APP)</th><th>TARGETED DEVICES</th><th>SUCCEEDED</th><th>FAILED</th><th>ADMIN</th>
          </tr></thead>
          <tbody>
            {broadcasts.map((row) => <tr key={row.id}>
              <td>{fmtDate(row.createdAt)}</td>
              <td className="mono">{row.version}</td>
              <td>{row.inAppCount}</td>
              <td>{row.targetedCount}</td>
              <td>{row.successCount}</td>
              <td>{row.failureCount}</td>
              <td className="mono">{row.sentByAdminId}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
      {!overview.error && broadcasts.length === 0 && (
        <div className="empty-inline">{overview.isPending ? 'Loading…' : 'No update broadcasts yet.'}</div>
      )}
    </section>

    {confirmMinimum && <div className="modal-scrim" role="dialog" aria-modal="true">
      <div className="modal-card">
        <div className="panel-heading">
          <div><div className="panel-kicker">FORCE UPDATE</div><h2>Raise the minimum version?</h2></div>
          <button className="icon-button" aria-label="Close" onClick={() => setConfirmMinimum(false)}><X size={16} /></button>
        </div>
        <p className="settings-copy">
          Every captain below <strong>{form.minimumVersion}</strong> will see a non-dismissible update dialog until they install the new version.
          Use this only when the release is mandatory.
        </p>
        <div className="modal-actions">
          <button className="button button-outline" onClick={() => setConfirmMinimum(false)}>Cancel</button>
          <button className="button button-primary" disabled={save.isPending} onClick={() => {
            setConfirmMinimum(false)
            save.mutate({
              latestVersion: form.latestVersion.trim(),
              minimumVersion: form.minimumVersion.trim(),
              downloadUrl: form.downloadUrl.trim(),
              releaseNotes: form.releaseNotes.trim(),
            })
          }}>Yes, force the update</button>
        </div>
      </div>
    </div>}

    {confirmBroadcast && <div className="modal-scrim" role="dialog" aria-modal="true">
      <div className="modal-card">
        <div className="panel-heading">
          <div><div className="panel-kicker">CONFIRM BROADCAST</div><h2>Send the update notification?</h2></div>
          <button className="icon-button" aria-label="Close" onClick={() => setConfirmBroadcast(false)}><X size={16} /></button>
        </div>
        <p className="settings-copy">{audience ? broadcastConfirmText(audience) : ''}</p>
        <p className="settings-copy">Version {overview.data?.settings.latestVersion} · <Download size={14} /> {overview.data?.settings.downloadUrl}</p>
        <div className="modal-actions">
          <button className="button button-outline" onClick={() => setConfirmBroadcast(false)}>Cancel</button>
          <button className="button button-primary" disabled={broadcast.isPending} onClick={() => broadcast.mutate()}>
            {broadcast.isPending ? 'Sending…' : 'Send to captains'}
          </button>
        </div>
      </div>
    </div>}
  </>
}

function QueryErrorLike({ error, retry }: { error: { message: string } | null; retry: () => void }) {
  if (!error) return null
  return <div className="error-banner" role="alert">
    <span><strong>Data not loaded:</strong> {error.message}</span>
    <button className="button button-outline" onClick={retry}>Retry</button>
  </div>
}
