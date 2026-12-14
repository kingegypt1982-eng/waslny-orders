import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Gift } from 'lucide-react'
import { API_BASE_URL } from './api-config'
import { useAdminAccess } from './useAdminAccess'
import {
  referralDate,
  referralMoney,
  referralStatusLabel,
  type ReferralOverview,
} from './referral-view'

class ReferralApiError extends Error {}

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
    throw new ReferralApiError(`Cannot reach the API at ${API_BASE_URL}.`)
  }
  if (response.status === 401) {
    localStorage.removeItem('wasalny-admin-token')
    throw new ReferralApiError('انتهت الجلسة. سجّل الدخول من جديد.')
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    const message = Array.isArray(body?.message) ? body.message.join(' ') : body?.message
    throw new ReferralApiError(message || `Request failed with status ${response.status}.`)
  }
  return response.json() as Promise<T>
}

type FormState = {
  enabled: boolean
  rewardAmount: string
  referralsPerReward: string
  qualifyingTrips: string
  maxRewardsPerCaptain: string
}

const toForm = (overview?: ReferralOverview): FormState => ({
  enabled: Boolean(overview?.settings.enabled),
  rewardAmount: String(overview?.settings.rewardAmount ?? 50),
  referralsPerReward: String(overview?.settings.referralsPerReward ?? 10),
  qualifyingTrips: String(overview?.settings.qualifyingTrips ?? 3),
  maxRewardsPerCaptain:
    overview?.settings.maxRewardsPerCaptain == null ? '' : String(overview.settings.maxRewardsPerCaptain),
})

/** Admin page: referral settings, live counters and the latest referrals. */
export default function ReferralsPage() {
  const cache = useQueryClient()
  const { isOwner } = useAdminAccess()
  const [form, setForm] = useState<FormState | null>(null)
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')

  const overview = useQuery<ReferralOverview, ReferralApiError>({
    queryKey: ['referrals'],
    queryFn: () => request('/admin/referrals'),
  })

  useEffect(() => {
    if (overview.data) setForm(toForm(overview.data))
  }, [overview.data])

  const save = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      request('/admin/referrals/settings', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      setActionError('')
      setNotice('تم حفظ إعدادات الإحالات.')
      cache.invalidateQueries({ queryKey: ['referrals'] })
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
      rewardAmount: Number(form.rewardAmount),
      referralsPerReward: Number(form.referralsPerReward),
      qualifyingTrips: Number(form.qualifyingTrips),
      maxRewardsPerCaptain: form.maxRewardsPerCaptain.trim() === '' ? null : Number(form.maxRewardsPerCaptain),
    })
  }

  const stats = overview.data?.stats
  const settings = overview.data?.settings

  return (
    <div dir="rtl">
      <div className="page-heading">
        <div>
          <div className="eyebrow">CAPTAIN REFERRALS</div>
          <h1>إحالة الكباتن</h1>
          <p>كل كابتن لديه كود ثابت. عند إكمال الكابتن المُحال عدد الرحلات المطلوب يصبح مؤهّلاً، وكل عدد محدد من الإحالات المؤهّلة يمنح المُحيل دفعة مكافأة.</p>
        </div>
      </div>

      {overview.error && (
        <div className="error-banner" role="alert">
          <span>تعذر تحميل بيانات الإحالات: {overview.error.message}</span>
          <button className="button button-outline" onClick={() => overview.refetch()}>إعادة المحاولة</button>
        </div>
      )}
      {actionError && <div className="error-banner" role="alert"><span>{actionError}</span></div>}
      {notice && <div className="success-banner" role="status">{notice}</div>}

      <section className="welcome-metrics">
        <article className="panel welcome-metric">
          <span>إجمالي الإحالات</span>
          <strong>{Number(stats?.total ?? 0)}</strong>
          <small>قيد الانتظار {Number(stats?.pending ?? 0)} · مؤهّلة {Number(stats?.qualified ?? 0)}</small>
        </article>
        <article className="panel welcome-metric">
          <span>المكافآت المدفوعة</span>
          <strong>{referralMoney(stats?.totalPaidAmount)}</strong>
          <small>{Number(stats?.paidRewards ?? 0)} مكافأة مدفوعة</small>
        </article>
        <article className="panel welcome-metric">
          <span>إحالات ملغاة</span>
          <strong>{Number(stats?.voided ?? 0)}</strong>
          <small>تُلغى عند تطابق الهاتف أو الرقم القومي أو عدم تفعيل المُحيل</small>
        </article>
      </section>

      <div className="welcome-layout">
        <section className="panel settings-panel">
          <div className="panel-heading">
            <div>
              <div className="panel-kicker">REFERRAL SETTINGS</div>
              <h2>إعدادات الإحالة</h2>
            </div>
            <span className="settings-icon orange-icon"><Gift size={18} /></span>
          </div>
          <p className="settings-copy">
            عند إيقاف النظام تبقى الإحالات مؤهّلة دون صرف، وتُصرف المكافآت المستحقة في أول احتساب بعد إعادة التفعيل.
          </p>
          {form ? (
            <>
              <div className="field-grid">
                <label className="checkbox-field">
                  <span>تفعيل نظام الإحالة</span>
                  <input
                    type="checkbox"
                    aria-label="تفعيل نظام الإحالة"
                    checked={form.enabled}
                    disabled={!isOwner}
                    onChange={(event) => update({ enabled: event.target.checked })}
                  />
                </label>
                <label>
                  قيمة المكافأة (جنيه)
                  <input
                    aria-label="قيمة المكافأة"
                    type="number"
                    min={0}
                    value={form.rewardAmount}
                    disabled={!isOwner}
                    onChange={(event) => update({ rewardAmount: event.target.value })}
                  />
                </label>
                <label>
                  عدد الإحالات لكل دفعة مكافأة
                  <input
                    aria-label="عدد الإحالات لكل دفعة مكافأة"
                    type="number"
                    min={1}
                    max={1000}
                    value={form.referralsPerReward}
                    disabled={!isOwner}
                    onChange={(event) => update({ referralsPerReward: event.target.value })}
                  />
                </label>
                <label>
                  عدد الرحلات المطلوب
                  <input
                    aria-label="عدد الرحلات المطلوب"
                    type="number"
                    min={1}
                    max={100}
                    value={form.qualifyingTrips}
                    disabled={!isOwner}
                    onChange={(event) => update({ qualifyingTrips: event.target.value })}
                  />
                </label>
                <label>
                  سقف المكافآت لكل كابتن (فارغ = بلا سقف)
                  <input
                    aria-label="سقف المكافآت لكل كابتن"
                    type="number"
                    min={1}
                    value={form.maxRewardsPerCaptain}
                    disabled={!isOwner}
                    onChange={(event) => update({ maxRewardsPerCaptain: event.target.value })}
                  />
                </label>
              </div>
              <div className="formula-note">
                <span>الحالة الحالية</span>
                <strong>
                  {settings?.enabled
                    ? `مفعّل — ${referralMoney(settings.rewardAmount)} لكل ${settings.referralsPerReward} إحالة مؤهّلة (بعد ${settings.qualifyingTrips} رحلات)`
                    : 'متوقف'}
                </strong>
              </div>
              {isOwner ? (
                <button type="button" className="button button-primary" disabled={save.isPending} onClick={submit}>
                  {save.isPending ? 'جارٍ الحفظ…' : 'حفظ الإعدادات'}
                </button>
              ) : (
                <p className="settings-copy">تعديل إعدادات الإحالة متاح لمالك النظام فقط.</p>
              )}
            </>
          ) : (
            <div className="empty-inline">{overview.isPending ? 'جارٍ التحميل…' : 'لا توجد إعدادات بعد.'}</div>
          )}
        </section>

        <section className="panel welcome-promo-panel">
          <div className="panel-heading">
            <div>
              <div className="panel-kicker">TOP REFERRERS</div>
              <h2>أكثر الكباتن إحالة</h2>
            </div>
          </div>
          {overview.data?.topReferrers?.length ? (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr><th>الكابتن</th><th>عدد المكافآت</th><th>الإجمالي</th></tr>
                </thead>
                <tbody>
                  {overview.data.topReferrers.map((row) => (
                    <tr key={row.referrerId}>
                      <td><strong>{row.referrer?.name ?? row.referrerId}</strong></td>
                      <td>{row.rewardCount}</td>
                      <td className="amount">{referralMoney(row.totalAmount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty-inline">{overview.isPending ? 'جارٍ التحميل…' : 'لا توجد مكافآت مدفوعة بعد.'}</div>
          )}
        </section>
      </div>

      <section className="panel welcome-candidates">
        <div className="panel-heading table-heading">
          <div>
            <div className="panel-kicker">LATEST REFERRALS</div>
            <h2>أحدث الإحالات</h2>
          </div>
        </div>
        {overview.data?.recent?.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr><th>المُحيل</th><th>المُحال</th><th>الكود</th><th>الحالة</th><th>التاريخ</th></tr>
              </thead>
              <tbody>
                {overview.data.recent.map((referral) => (
                  <tr key={referral.id}>
                    <td>{referral.referrer?.name ?? '—'}</td>
                    <td>{referral.referredCaptain?.name ?? '—'}</td>
                    <td>{referral.referralCode}</td>
                    <td>{referralStatusLabel(referral.status)}</td>
                    <td>{referralDate(referral.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-inline">{overview.isPending ? 'جارٍ التحميل…' : 'لا توجد إحالات بعد.'}</div>
        )}
      </section>
    </div>
  )
}
