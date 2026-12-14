import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Globe2, MessageCircle, ShieldCheck } from 'lucide-react'
import {
  describeLeadError,
  formFromSettings,
  settingsPayload,
  siteApi,
  validateSettingsForm,
  type SiteApiError,
  type SiteSettingsForm,
  type SiteSettingsRecord,
} from './site-admin-api'
import { useCanEdit } from './useAdminAccess'

const FIELDS: { key: keyof SiteSettingsForm; label: string; placeholder: string; hint: string }[] = [
  {
    key: 'facebookUrl',
    label: 'Facebook page URL',
    placeholder: 'https://facebook.com/wasalny',
    hint: 'Must start with https:// and point to facebook.com or fb.com.',
  },
  {
    key: 'instagramUrl',
    label: 'Instagram profile URL',
    placeholder: 'https://instagram.com/wasalny',
    hint: 'Must start with https:// and point to instagram.com.',
  },
  {
    key: 'tiktokUrl',
    label: 'TikTok profile URL',
    placeholder: 'https://tiktok.com/@wasalny',
    hint: 'Must start with https:// and point to tiktok.com.',
  },
  {
    key: 'whatsappNumber',
    label: 'WhatsApp support number',
    placeholder: '+201012345678',
    hint: 'Digits only (8–15). Used by the website contact buttons.',
  },
  {
    key: 'supportEmail',
    label: 'Support email',
    placeholder: 'support@wasalny.app',
    hint: 'Shown publicly on the website. Leave empty to hide it.',
  },
]

export default function SiteSettingsPage() {
  const cache = useQueryClient()
  const canEdit = useCanEdit('GROWTH')
  const settings = useQuery<SiteSettingsRecord, SiteApiError>({
    queryKey: ['site-settings'],
    queryFn: () => siteApi<SiteSettingsRecord>('/admin/site-settings'),
  })
  const [form, setForm] = useState<SiteSettingsForm>(() => formFromSettings())
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (settings.data) setForm(formFromSettings(settings.data))
  }, [settings.data])

  const save = useMutation({
    mutationFn: () =>
      siteApi<SiteSettingsRecord>('/admin/site-settings', {
        method: 'PUT',
        body: JSON.stringify(settingsPayload(form)),
      }),
    onSuccess: () => {
      setError('')
      setMessage('تم حفظ إعدادات الموقع بنجاح. ستظهر القيم المضبوطة فقط على الموقع.')
      void cache.invalidateQueries({ queryKey: ['site-settings'] })
    },
    onError: (err: unknown) => {
      setMessage('')
      setError(describeLeadError(err))
    },
  })

  const change = (key: keyof SiteSettingsForm, value: string) => {
    setMessage('')
    setError('')
    setForm((current) => ({ ...current, [key]: value }))
  }

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const validationError = validateSettingsForm(form)
    if (validationError) {
      setMessage('')
      setError(validationError)
      return
    }
    save.mutate()
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">PUBLIC WEBSITE</div>
          <h1>Site settings</h1>
          <p>Control the social links, WhatsApp number and support email shown on the public website.</p>
        </div>
      </div>

      {settings.error && (
        <div className="error-banner" role="alert">
          <span><strong>Data not loaded:</strong> {settings.error.message}</span>
          <button className="button button-outline" onClick={() => settings.refetch()}>Retry</button>
        </div>
      )}
      {error && <div className="error-banner" role="alert"><span><strong>لم يتم الحفظ:</strong> {error}</span></div>}
      {message && <div className="success-banner" role="status">{message}</div>}

      <form className="settings-grid" onSubmit={submit}>
        <section className="panel settings-panel">
          <div className="panel-heading">
            <div><div className="panel-kicker">SOCIAL LINKS</div><h2>Public channels</h2></div>
            <span className="settings-icon"><Globe2 size={18} /></span>
          </div>
          <p className="settings-copy">
            Only the fields filled here are returned by <code>GET /public/site-settings</code>.
            Empty fields are hidden from the website.
          </p>
          <div className="field-grid">
            {FIELDS.slice(0, 3).map((field) => (
              <label key={field.key} className="field-wide">
                {field.label}
                <input
                  type="url"
                  inputMode="url"
                  disabled={!canEdit}
                  value={form[field.key]}
                  onChange={(event) => change(field.key, event.target.value)}
                  placeholder={field.placeholder}
                />
                <small className="settings-copy" style={{ margin: '2px 0 0' }}>{field.hint}</small>
              </label>
            ))}
          </div>
        </section>

        <section className="panel settings-panel">
          <div className="panel-heading">
            <div><div className="panel-kicker">CONTACT</div><h2>How clients reach you</h2></div>
            <span className="settings-icon"><MessageCircle size={18} /></span>
          </div>
          <p className="settings-copy">
            The WhatsApp number is used for the call/WhatsApp buttons. It must contain digits only.
          </p>
          <div className="field-grid">
            {FIELDS.slice(3).map((field) => (
              <label key={field.key} className="field-wide">
                {field.label}
                <input
                  type={field.key === 'supportEmail' ? 'email' : 'tel'}
                  inputMode={field.key === 'supportEmail' ? 'email' : 'tel'}
                  disabled={!canEdit}
                  value={form[field.key]}
                  onChange={(event) => change(field.key, event.target.value)}
                  placeholder={field.placeholder}
                />
                <small className="settings-copy" style={{ margin: '2px 0 0' }}>{field.hint}</small>
              </label>
            ))}
          </div>
          <div className="formula-note">
            <span>PRIVACY</span>
            <strong>هذه بيانات تواصل عامة فقط. لا تضع أرقامًا خاصة أو بريدًا شخصيًا.</strong>
          </div>
        </section>

        <div className="settings-save">
          <span><ShieldCheck size={14} /> Public website content — admins only.</span>
          <button className="button button-primary" type="submit" disabled={!canEdit || save.isPending || settings.isPending}>
            <Check size={15} /> {save.isPending ? 'Saving…' : 'Save settings'}
          </button>
        </div>
      </form>
    </>
  )
}
