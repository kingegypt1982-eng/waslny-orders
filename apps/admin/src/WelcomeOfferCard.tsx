import { Gift, RotateCcw } from 'lucide-react'
import {
  welcomeDate,
  welcomeMoney,
  welcomePercent,
  type WelcomeOfferOverview,
} from './welcome-offer-view'

type Props = {
  data?: WelcomeOfferOverview
  error?: { message: string } | null
  onRetry?: () => void
}

/** Aggregate welcome-offer counters for the dashboard home page. */
export default function WelcomeOfferCard({ data, error, onRetry }: Props) {
  const stats = data?.stats
  const settings = data?.settings
  return (
    <article className="panel welcome-card" dir="rtl">
      <div className="panel-heading">
        <div>
          <div className="panel-kicker">WELCOME OFFER</div>
          <h2>العرض الترحيبي</h2>
        </div>
        <span className="settings-icon orange-icon"><Gift size={18} /></span>
      </div>

      {error ? (
        <div className="download-error" role="alert">
          <span>تعذر تحميل بيانات العرض الترحيبي: {error.message}</span>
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
              <span>المستفيدون</span>
              <strong>{Number(stats?.grantedCount ?? 0)} / {Number(stats?.captainLimit ?? 0)}</strong>
            </div>
            <div className="welcome-stat">
              <span>إجمالي البونص الممنوح</span>
              <strong>{welcomeMoney(stats?.totalBonusAmount)}</strong>
            </div>
            <div className="welcome-stat">
              <span>كباتن فترة العمولة الترويجية</span>
              <strong>{Number(stats?.activePromoCount ?? 0)}</strong>
            </div>
          </div>

          <div className="welcome-meta">
            <span className={`welcome-state ${settings?.enabled ? 'on' : 'off'}`}>
              {settings?.enabled ? 'العرض مفعّل' : 'العرض متوقف'}
            </span>
            <span>
              البونص {welcomeMoney(settings?.bonusAmount)} · العمولة {welcomePercent(settings?.promoCommissionPercent)} لمدة {Number(settings?.durationDays ?? 0)} يوماً
            </span>
          </div>

          {data?.promoCaptains?.length ? (
            <ul className="welcome-ends">
              {data.promoCaptains.slice(0, 3).map((grant) => (
                <li key={grant.id}>
                  <span>{grant.captain?.name ?? 'كابتن'}</span>
                  <b>تنتهي {welcomeDate(grant.promoEndsAt)}</b>
                </li>
              ))}
            </ul>
          ) : (
            <p className="welcome-empty">لا توجد فترات ترويجية نشطة حالياً.</p>
          )}
        </>
      )}
    </article>
  )
}
