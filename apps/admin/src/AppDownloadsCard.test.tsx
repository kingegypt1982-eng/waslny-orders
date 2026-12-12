import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import AppDownloadsCard, { type AppDownloadStats } from './AppDownloadsCard'

const stats: AppDownloadStats = {
  total: 421,
  today: 12,
  last7Days: 96,
  bySource: { website: 300, qr: 80, update: 11, other: 30 },
  byDevice: { android: 360, ios: 45, desktop: 10, other: 6 },
}

describe('AppDownloadsCard', () => {
  afterEach(cleanup)

  it('shows totals, the 7-day window and the source/device split', () => {
    render(<AppDownloadsCard data={stats} />)

    expect(screen.getByText('تحميلات التطبيق')).toBeTruthy()
    expect(screen.getByText('الإجمالي').parentElement?.textContent).toContain('421')
    expect(screen.getByText('اليوم').parentElement?.textContent).toContain('12')
    expect(screen.getByText('آخر 7 أيام').parentElement?.textContent).toContain('96')

    expect(screen.getByText('حسب المصدر')).toBeTruthy()
    expect(screen.getByText('حسب الجهاز')).toBeTruthy()
    for (const [label, value] of [
      ['الموقع', '300'],
      ['رمز QR', '80'],
      ['تحديث التطبيق', '11'],
      ['أندرويد', '360'],
      ['iPhone / iOS', '45'],
    ]) {
      expect(screen.getByText(label).parentElement?.textContent).toContain(value)
    }
  })

  it('renders zero counters before the first click is recorded', () => {
    render(<AppDownloadsCard />)

    const card = screen.getByText('تحميلات التطبيق').closest('article')
    expect(card?.textContent).toContain('0')
    expect(card?.textContent).toContain('أندرويد')
  })

  it('surfaces a load failure without losing the card title', () => {
    const retry = vi.fn()
    render(<AppDownloadsCard error={{ message: 'network down' }} onRetry={retry} />)

    expect(screen.getByText('تحميلات التطبيق')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('network down')
    screen.getByRole('button', { name: /إعادة المحاولة/ }).click()
    expect(retry).toHaveBeenCalledTimes(1)
  })
})
