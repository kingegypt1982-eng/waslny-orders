import { Download, RotateCcw } from 'lucide-react'

export type AppDownloadStats = {
  total: number
  today: number
  last7Days: number
  bySource: { website: number; qr: number; update: number; other: number }
  byDevice: { android: number; ios: number; desktop: number; other: number }
}

type Props = {
  data?: AppDownloadStats
  error?: { message: string } | null
  onRetry?: () => void
}

const numberText = (value: number | undefined) => new Intl.NumberFormat('en-US').format(Number(value ?? 0))

const SOURCE_LABELS: { key: keyof AppDownloadStats['bySource']; label: string }[] = [
  { key: 'website', label: 'الموقع' },
  { key: 'qr', label: 'رمز QR' },
  { key: 'update', label: 'تحديث التطبيق' },
  { key: 'other', label: 'أخرى' },
]

const DEVICE_LABELS: { key: keyof AppDownloadStats['byDevice']; label: string }[] = [
  { key: 'android', label: 'أندرويد' },
  { key: 'ios', label: 'iPhone / iOS' },
  { key: 'desktop', label: 'سطح المكتب' },
  { key: 'other', label: 'أخرى' },
]

/**
 * Aggregate download counters for the dashboard home page. The API stores only
 * a coarse source/device label, so this card never shows personal data.
 */
export default function AppDownloadsCard({ data, error, onRetry }: Props) {
  return (
    <article className="panel download-card" dir="rtl">
      <div className="panel-heading">
        <div>
          <div className="panel-kicker">APP DOWNLOADS</div>
          <h2>تحميلات التطبيق</h2>
        </div>
        <span className="settings-icon"><Download size={18} /></span>
      </div>

      {error ? (
        <div className="download-error" role="alert">
          <span>تعذر تحميل إحصائيات التحميل: {error.message}</span>
          {onRetry && (
            <button type="button" className="button button-outline" onClick={() => onRetry()}>
              <RotateCcw size={14} /> إعادة المحاولة
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="download-grid">
            <div className="download-stat">
              <span>الإجمالي</span>
              <strong>{numberText(data?.total)}</strong>
            </div>
            <div className="download-stat">
              <span>اليوم</span>
              <strong>{numberText(data?.today)}</strong>
            </div>
            <div className="download-stat">
              <span>آخر 7 أيام</span>
              <strong>{numberText(data?.last7Days)}</strong>
            </div>
          </div>

          <div className="download-splits">
            <div>
              <span className="download-label">حسب المصدر</span>
              <div className="download-chips">
                {SOURCE_LABELS.map(({ key, label }) => (
                  <span className="download-chip" key={key}>
                    {label} <b>{numberText(data?.bySource?.[key])}</b>
                  </span>
                ))}
              </div>
            </div>
            <div>
              <span className="download-label">حسب الجهاز</span>
              <div className="download-chips">
                {DEVICE_LABELS.map(({ key, label }) => (
                  <span className="download-chip" key={key}>
                    {label} <b>{numberText(data?.byDevice?.[key])}</b>
                  </span>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </article>
  )
}
