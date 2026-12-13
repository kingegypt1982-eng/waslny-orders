import { Gift, RotateCcw } from 'lucide-react'
import { referralMoney, type ReferralOverview } from './referral-view'

type Props = {
  data?: ReferralOverview
  error?: { message: string } | null
  onRetry?: () => void
}

/** Aggregate captain-referral counters for the dashboard home page. */
export default function ReferralsCard({ data, error, onRetry }: Props) {
  const stats = data?.stats
  const settings = data?.settings
  return (
    <article className="panel welcome-card" dir="rtl">
      <div className="panel-heading">
        <div>
          <div className="panel-kicker">CAPTAIN REFERRALS</div>
          <h2>إحالة الكباتن</h2>
        </div>
        <span className="settings-icon orange-icon"><Gift size={18} /></span>
      </div>

      {error ? (
        <div className="download-error" role="alert">
          <span>تعذر تحميل بيانات الإحالات: {error.message}</span>
          {onRetry && (
            <button type="button" className="button button-outline" onClick={() => onRetry()}>
              <RotateCcw size={14} /> إعادة المحاولة
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="welcome-grid">
            <div className="welcome-stat">
              <span>إجمالي الإحالات</span>
              <strong>{Number(stats?.total ?? 0)}</strong>
            </div>
            <div className="welcome-stat">
              <span>إحالات مؤهّلة</span>
              <strong>{Number(stats?.qualified ?? 0)}</strong>
            </div>
            <div className="welcome-stat">
              <span>إجمالي المكافآت المدفوعة</span>
              <strong>{referralMoney(stats?.totalPaidAmount)}</strong>
            </div>
          </div>

          <div className="welcome-meta">
            <span className={`welcome-state ${settings?.enabled ? 'on' : 'off'}`}>
              {settings?.enabled ? 'النظام مفعّل' : 'النظام متوقف'}
            </span>
            <span>
              المكافأة {referralMoney(settings?.rewardAmount)} لكل {Number(settings?.referralsPerReward ?? 0)} إحالة
              مؤهّلة · بعد {Number(settings?.qualifyingTrips ?? 0)} رحلات
              {settings?.maxRewardsPerCaptain == null
                ? ' · بلا سقف'
                : ` · سقف ${Number(settings.maxRewardsPerCaptain)} مكافآت`}
            </span>
          </div>

          {data?.recent?.length ? (
            <ul className="welcome-ends">
              {data.recent.slice(0, 3).map((referral) => (
                <li key={referral.id}>
                  <span>{referral.referredCaptain?.name ?? 'كابتن'}</span>
                  <b>
                    {referral.status === 'QUALIFIED'
                      ? 'مؤهّلة'
                      : referral.status === 'VOID'
                        ? 'ملغاة'
                        : 'قيد الانتظار'}
                  </b>
                </li>
              ))}
            </ul>
          ) : (
            <p className="welcome-empty">لا توجد إحالات مسجّلة بعد.</p>
          )}
        </>
      )}
    </article>
  )
}
