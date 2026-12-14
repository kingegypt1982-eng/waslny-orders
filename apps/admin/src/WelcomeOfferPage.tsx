import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Gift, Search, UserPlus } from 'lucide-react'
import { API_BASE_URL } from './api-config'
import { useAdminAccess } from './useAdminAccess'
import {
  welcomeDate,
  welcomeMoney,
  welcomePercent,
  type WelcomeOfferCandidateList,
  type WelcomeOfferOverview,
} from './welcome-offer-view'

class WelcomeApiError extends Error {}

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
    throw new WelcomeApiError(`Cannot reach the API at ${API_BASE_URL}.`)
  }
  if (response.status === 401) {
    localStorage.removeItem('wasalny-admin-token')
    throw new WelcomeApiError('انتهت الجلسة. سجّل الدخول من جديد.')
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: unknown }
    throw new WelcomeApiError(
      typeof body.message === 'string' ? body.message : `Request failed (${response.status})`,
    )
  }
  return response.json() as Promise<T>
}

type FormState = {
  enabled: boolean
  captainLimit: string
  bonusAmount: string
  promoCommissionPercent: string
  durationDays: string
}

const toForm = (overview?: WelcomeOfferOverview): FormState => ({
  enabled: Boolean(overview?.settings.enabled),
  captainLimit: String(overview?.settings.captainLimit ?? 50),
  bonusAmount: String(overview?.settings.bonusAmount ?? 100),
  promoCommissionPercent: String(overview?.settings.promoCommissionPercent ?? 5),
  durationDays: String(overview?.settings.durationDays ?? 30),
})

/** Admin page: settings, live counters, active promo windows and manual grants. */
export default function WelcomeOfferPage() {
  const cache = useQueryClient()
  const { isOwner } = useAdminAccess()
  const [form, setForm] = useState<FormState | null>(null)
  const [search, setSearch] = useState('')
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')

  const overview = useQuery<WelcomeOfferOverview, WelcomeApiError>({
    queryKey: ['welcome-offer'],
    queryFn: () => request('/admin/welcome-offer'),
  })
  const candidates = useQuery<WelcomeOfferCandidateList, WelcomeApiError>({
    queryKey: ['welcome-offer-candidates', search],
    queryFn: () =>
      request(`/admin/welcome-offer/candidates?take=100${search ? `&search=${encodeURIComponent(search)}` : ''}`),
  })

  useEffect(() => {
    if (overview.data) setForm(toForm(overview.data))
  }, [overview.data])

  const save = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      request('/admin/welcome-offer/settings', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      setActionError('')
      setNotice('تم حفظ إعدادات العرض الترحيبي.')
      cache.invalidateQueries({ queryKey: ['welcome-offer'] })
    },
    onError: (error: Error) => {
      setNotice('')
      setActionError(error.message)
    },
  })

  const grant = useMutation({
    mutationFn: (captainId: string) =>
      request<{ granted: boolean; alreadyGranted: boolean }>(
        `/admin/welcome-offer/grants/${captainId}`,
        { method: 'POST' },
      ),
    onSuccess: (result) => {
      setActionError('')
      setNotice(
        result.alreadyGranted
          ? 'هذا الكابتن حصل على البونص مسبقاً.'
          : 'تم منح البونص وبدء فترة العمولة الترويجية.',
      )
      cache.invalidateQueries({ queryKey: ['welcome-offer'] })
      cache.invalidateQueries({ queryKey: ['welcome-offer-candidates'] })
    },
    onError: (error: Error) => {
      setNotice('')
      setActionError(error.message)
    },
  })

  const update = (patch: Partial<FormState>) => {
    setNotice('')
    setForm((current) => (current ? { ...current, ...patch } : current))
  }

  const submit = () => {
    if (!form) return
    save.mutate({
      enabled: form.enabled,
      captainLimit: Number(form.captainLimit),
      bonusAmount: Number(form.bonusAmount),
      promoCommissionPercent: Number(form.promoCommissionPercent),
      durationDays: Number(form.durationDays),
    })
  }

  const stats = overview.data?.stats
  const settings = overview.data?.settings

  return (
    <div dir="rtl">
      <div className="page-heading">
        <div>
          <div className="eyebrow">CAPTAIN ACQUISITION</div>
          <h1>العرض الترحيبي</h1>
          <p>بونص ترحيب لأول 50 كابتن، مع عمولة ترويجية لمدة محددة لكل كابتن.</p>
        </div>
      </div>

      {overview.error && (
        <div className="error-banner" role="alert">
          <span>تعذر تحميل بيانات العرض: {overview.error.message}</span>
          <button className="button button-outline" onClick={() => overview.refetch()}>إعادة المحاولة</button>
        </div>
      )}
      {actionError && <div className="error-banner" role="alert"><span>{actionError}</span></div>}
      {notice && <div className="success-banner" role="status">{notice}</div>}

      <section className="welcome-metrics">
        <article className="panel welcome-metric">
          <span>المستفيدون</span>
          <strong>{Number(stats?.grantedCount ?? 0)} / {Number(stats?.captainLimit ?? 0)}</strong>
          <small>المتبقي {Number(stats?.remaining ?? 0)}</small>
        </article>
        <article className="panel welcome-metric">
          <span>إجمالي البونص الممنوح</span>
          <strong>{welcomeMoney(stats?.totalBonusAmount)}</strong>
          <small>يُضاف مباشرة إلى رصيد المحفظة</small>
        </article>
        <article className="panel welcome-metric">
          <span>كباتن فترة العمولة الترويجية</span>
          <strong>{Number(stats?.activePromoCount ?? 0)}</strong>
          <small>حسب تاريخ الانتهاء المسجّل لكل منح</small>
        </article>
      </section>

      <div className="welcome-layout">
        <section className="panel settings-panel">
          <div className="panel-heading">
            <div>
              <div className="panel-kicker">OFFER SETTINGS</div>
              <h2>إعدادات العرض</h2>
            </div>
            <span className="settings-icon orange-icon"><Gift size={18} /></span>
          </div>
          <p className="settings-copy">
            التغييرات تُحفظ فوراً وتنطبق على المنح الجديدة فقط؛ منح الكباتن السابقين يحتفظ بالقيم المجمّدة وقت المنح.
          </p>
          {form ? (
            <>
              <div className="field-grid">
                <label className="checkbox-field">
                  <span>تفعيل العرض (المنح التلقائي عند القبول)</span>
                  <input
                    type="checkbox"
                    aria-label="تفعيل العرض"
                    checked={form.enabled}
                    disabled={!isOwner}
                    onChange={(event) => update({ enabled: event.target.checked })}
                  />
                </label>
                <label>
                  عدد الكباتن
                  <input aria-label="عدد الكباتن" type="number" min={1} value={form.captainLimit} disabled={!isOwner} onChange={(event) => update({ captainLimit: event.target.value })} />
                </label>
                <label>
                  قيمة البونص (جنيه)
                  <input aria-label="قيمة البونص" type="number" min={0} value={form.bonusAmount} disabled={!isOwner} onChange={(event) => update({ bonusAmount: event.target.value })} />
                </label>
                <label>
                  نسبة العمولة الترويجية (%)
                  <input aria-label="نسبة العمولة الترويجية" type="number" min={0} max={100} value={form.promoCommissionPercent} disabled={!isOwner} onChange={(event) => update({ promoCommissionPercent: event.target.value })} />
                </label>
                <label>
                  مدة العرض (أيام)
                  <input aria-label="مدة العرض" type="number" min={1} max={365} value={form.durationDays} disabled={!isOwner} onChange={(event) => update({ durationDays: event.target.value })} />
                </label>
              </div>
              <div className="formula-note">
                <span>الحالة الحالية</span>
                <strong>{settings?.enabled ? `مفعّل — ${welcomePercent(settings.promoCommissionPercent)} لمدة ${settings.durationDays} يوماً` : 'متوقف'}</strong>
              </div>
              {isOwner ? (
                <button type="button" className="button button-primary" disabled={save.isPending} onClick={submit}>
                  {save.isPending ? 'جارٍ الحفظ…' : 'حفظ الإعدادات'}
                </button>
              ) : (
                <p className="settings-copy">تعديل إعدادات العرض متاح لمالك النظام فقط.</p>
              )}
            </>
          ) : (
            <div className="empty-inline">{overview.isPending ? 'جارٍ التحميل…' : 'لا توجد إعدادات بعد.'}</div>
          )}
        </section>

        <section className="panel welcome-promo-panel">
          <div className="panel-heading">
            <div>
              <div className="panel-kicker">ACTIVE WINDOWS</div>
              <h2>كباتن في الفترة الترويجية</h2>
            </div>
          </div>
          {overview.data?.promoCaptains?.length ? (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr><th>الكابتن</th><th>البونص</th><th>العمولة</th><th>بدأت</th><th>تنتهي</th></tr>
                </thead>
                <tbody>
                  {overview.data.promoCaptains.map((grant) => (
                    <tr key={grant.id}>
                      <td><strong>{grant.captain?.name ?? grant.captainId}</strong></td>
                      <td className="amount">{welcomeMoney(grant.bonusAmount)}</td>
                      <td>{welcomePercent(grant.promoCommissionPercent)}</td>
                      <td>{welcomeDate(grant.grantedAt)}</td>
                      <td>{welcomeDate(grant.promoEndsAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty-inline">{overview.isPending ? 'جارٍ التحميل…' : 'لا توجد فترات ترويجية نشطة.'}</div>
          )}
        </section>
      </div>

      <section className="panel welcome-candidates">
        <div className="panel-heading table-heading">
          <div>
            <div className="panel-kicker">MANUAL GRANTS</div>
            <h2>كباتن معتمدون بلا منح</h2>
          </div>
          <label className="search-field">
            <Search size={16} />
            <input aria-label="بحث عن كابتن" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="الاسم أو البريد أو الهاتف" />
          </label>
        </div>
        <p className="settings-copy">
          امنح العرض يدوياً للكباتن الذين اعتُمدوا قبل تفعيل العرض. المنح يحترم الحد المتبقي وهو آمن لإعادة التنفيذ.
        </p>
        {candidates.error && <div className="error-banner" role="alert"><span>{candidates.error.message}</span></div>}
        {candidates.data?.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr><th>الكابتن</th><th>البيانات</th><th>اعتُمد</th>{isOwner && <th />}</tr>
              </thead>
              <tbody>
                {candidates.data.map((captain) => (
                  <tr key={captain.id}>
                    <td><strong>{captain.name}</strong><small>{captain.email}</small></td>
                    <td>{captain.phone ?? '—'}<small>{captain.captain?.vehicleType ?? ''} {captain.captain?.vehiclePlate ?? ''}</small></td>
                    <td>{welcomeDate(captain.captain?.approvedAt)}</td>
                    <td>
                      {isOwner ? (
                        <button
                          type="button"
                          className="button button-outline"
                          disabled={grant.isPending || Number(stats?.remaining ?? 0) <= 0}
                          onClick={() => grant.mutate(captain.id)}
                        >
                          <UserPlus size={14} /> منح العرض
                        </button>
                      ) : (
                        <span className="muted">مالك النظام فقط</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-inline">
            {candidates.isPending ? 'جارٍ التحميل…' : 'لا يوجد كباتن معتمدون بلا منح.'}
          </div>
        )}
      </section>
    </div>
  )
}
