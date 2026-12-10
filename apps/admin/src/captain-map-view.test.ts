import { describe, expect, it } from 'vitest'
import {
  captainStatusLabel,
  captainStatusShortLabel,
  filterCaptains,
  lastUpdatedText,
  ratingLabel,
  relativeTime,
  sanitizeCaptainMapResponse,
  sortCaptains,
  summaryItems,
  validMapPoint,
  vehicleTypeLabel,
  type CaptainMapCaptain,
} from './captain-map-view'

const NOW = new Date('2026-12-10T12:00:00.000Z').getTime()
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

const captain = (overrides: Partial<CaptainMapCaptain> = {}): CaptainMapCaptain => ({
  id: 'u1',
  name: 'Ahmed Ali',
  vehicleType: 'Motorcycle',
  rating: 4.5,
  status: 'ACTIVE',
  lat: 30.0444,
  lng: 31.2357,
  lastSeenAt: minutesAgo(1),
  activeOrderId: null,
  inactiveReason: null,
  ...overrides,
})

describe('validMapPoint', () => {
  it('accepts finite in-range coordinates, including a single zero axis', () => {
    expect(validMapPoint(30.0131, 31.2089)).toEqual({ lat: 30.0131, lng: 31.2089 })
    expect(validMapPoint(0, 31.2)).toEqual({ lat: 0, lng: 31.2 })
    expect(validMapPoint(-90, 180)).toEqual({ lat: -90, lng: 180 })
  })

  it('rejects null, NaN, infinities, out-of-range values and the (0,0) placeholder', () => {
    expect(validMapPoint(null, 31)).toBeNull()
    expect(validMapPoint(30, undefined)).toBeNull()
    expect(validMapPoint(Number.NaN, 31)).toBeNull()
    expect(validMapPoint(30, Number.POSITIVE_INFINITY)).toBeNull()
    expect(validMapPoint(90.1, 31)).toBeNull()
    expect(validMapPoint(30, -180.5)).toBeNull()
    expect(validMapPoint(0, 0)).toBeNull()
  })
})

describe('sanitizeCaptainMapResponse', () => {
  it('drops invalid and duplicate rows and enforces BUSY-by-order', () => {
    const result = sanitizeCaptainMapResponse({
      captains: [
        captain({ id: 'a', name: 'Active One' }),
        captain({
          id: 'b',
          name: 'Busy One',
          status: 'BUSY',
          activeOrderId: 'o1',
          lastSeenAt: minutesAgo(3),
        }),
        // BUSY without an order is not trustworthy; the UI degrades it.
        captain({ id: 'c', name: 'Bad Busy', status: 'BUSY', activeOrderId: null }),
        captain({ id: 'd', name: 'NaN', lat: Number.NaN }),
        captain({ id: 'e', name: 'Null Island', lat: 0, lng: 0 }),
        captain({ id: 'f', name: 'Out of range', lat: 91 }),
        captain({ id: 'a', name: 'Duplicate' }),
        { id: '', name: 'No id', lat: 30, lng: 31 },
        { id: 'g', lat: 30, lng: 31 },
      ],
    })

    expect(result.captains.map((row) => row.id)).toEqual(['a', 'b', 'c'])
    expect(result.captains.find((row) => row.id === 'b')).toMatchObject({
      status: 'BUSY',
      activeOrderId: 'o1',
    })
    expect(result.captains.find((row) => row.id === 'c')).toMatchObject({
      status: 'INACTIVE',
      activeOrderId: null,
    })
    expect(result.summary).toEqual({
      active: 1,
      busy: 1,
      inactive: 1,
      noLocation: 0,
      total: 3,
    })
  })

  it('keeps the fleet-wide server summary even when the returned rows are truncated', () => {
    const result = sanitizeCaptainMapResponse({
      summary: { active: 900, busy: 12, inactive: 40, noLocation: 5, total: 957 },
      captains: [captain({ id: 'a' })],
    })

    expect(result.captains).toHaveLength(1)
    expect(result.summary).toEqual({
      active: 900,
      busy: 12,
      inactive: 40,
      noLocation: 5,
      total: 957,
    })
  })

  it('falls back to row counts per field when the server summary is invalid', () => {
    const result = sanitizeCaptainMapResponse({
      summary: { active: 'nope', busy: -1, inactive: 1.8, noLocation: 2 },
      captains: [
        captain({ id: 'a' }),
        captain({ id: 'b', status: 'BUSY', activeOrderId: 'o1' }),
        captain({ id: 'c', status: 'INACTIVE', inactiveReason: 'STALE' }),
      ],
    })

    expect(result.summary).toEqual({
      active: 1,
      busy: 1,
      inactive: 1,
      noLocation: 2,
      total: 5,
    })
  })

  it('returns a safe empty payload for malformed input', () => {
    expect(sanitizeCaptainMapResponse(null)).toEqual({
      summary: { active: 0, busy: 0, inactive: 0, noLocation: 0, total: 0 },
      captains: [],
    })
    expect(sanitizeCaptainMapResponse({ captains: 'nope' }).captains).toEqual([])
  })

  it('normalises invalid dates and non-finite ratings', () => {
    const result = sanitizeCaptainMapResponse({
      captains: [captain({ id: 'a', lastSeenAt: 'not-a-date', rating: Number.NaN })],
    })
    expect(result.captains[0]).toMatchObject({ lastSeenAt: null, rating: 0 })
  })
})

describe('captainStatusLabel', () => {
  it('labels every status in Arabic, including the inactive reason', () => {
    expect(captainStatusLabel('ACTIVE', null)).toBe('نشط')
    expect(captainStatusLabel('BUSY', null)).toBe('مشغول')
    expect(captainStatusLabel('INACTIVE', 'OFFLINE')).toBe('غير نشط: غير متصل')
    expect(captainStatusLabel('INACTIVE', 'STALE')).toBe('غير نشط: آخر موقع قديم')
    expect(captainStatusLabel('INACTIVE', null)).toBe('غير نشط')
  })

  it('also exposes English labels', () => {
    expect(captainStatusLabel('ACTIVE', null, 'en')).toBe('Active')
    expect(captainStatusLabel('INACTIVE', 'STALE', 'en')).toBe('Inactive: stale location')
    expect(captainStatusShortLabel('BUSY', 'en')).toBe('Busy')
  })
})

describe('vehicleTypeLabel', () => {
  it('maps the free-text registration values to Arabic', () => {
    expect(vehicleTypeLabel('Motorcycle')).toBe('دراجة نارية')
    expect(vehicleTypeLabel('BIKE')).toBe('دراجة نارية')
    expect(vehicleTypeLabel('Van')).toBe('فان')
    expect(vehicleTypeLabel('Truck')).toBe('شاحنة')
    expect(vehicleTypeLabel('Tricycle')).toBe('توك توك')
  })

  it('keeps unknown values, and labels empty ones', () => {
    expect(vehicleTypeLabel('Custom cart')).toBe('Custom cart')
    expect(vehicleTypeLabel(null)).toBe('غير محدد')
    expect(vehicleTypeLabel('  ', 'en')).toBe('Not specified')
    expect(vehicleTypeLabel('Car', 'en')).toBe('Car')
  })
})

describe('relativeTime', () => {
  it('formats Arabic relative times for every unit', () => {
    expect(relativeTime(minutesAgo(0), NOW)).toBe('الآن')
    expect(relativeTime(minutesAgo(0.5), NOW)).toBe('منذ 30 ثانية')
    expect(relativeTime(minutesAgo(3), NOW)).toBe('منذ 3 دقائق')
    expect(relativeTime(minutesAgo(120), NOW)).toBe('منذ ساعتين')
    expect(relativeTime(minutesAgo(3 * 24 * 60), NOW)).toBe('منذ 3 أيام')
    expect(relativeTime(minutesAgo(29 * 24 * 60), NOW)).toBe('منذ 29 يوماً')
  })

  it('handles a single unit, English, missing and invalid values', () => {
    expect(relativeTime(minutesAgo(1), NOW)).toBe('منذ دقيقة')
    expect(relativeTime(minutesAgo(1), NOW, 'en')).toBe('1 minute ago')
    expect(relativeTime(minutesAgo(3), NOW, 'en')).toBe('3 minutes ago')
    expect(relativeTime(null, NOW)).toBe('غير معروف')
    expect(relativeTime('invalid', NOW, 'en')).toBe('Unknown')
  })

  it('never shows a negative duration for a future heartbeat', () => {
    const future = new Date(NOW + 90_000).toISOString()
    expect(relativeTime(future, NOW)).toBe('الآن')
  })
})

describe('sortCaptains and filterCaptains', () => {
  const rows = [
    captain({ id: 'i1', name: 'Omar', status: 'INACTIVE', inactiveReason: 'OFFLINE' }),
    captain({ id: 'a2', name: 'Ahmed', status: 'ACTIVE' }),
    captain({ id: 'b1', name: 'Zed', status: 'BUSY', activeOrderId: 'o1' }),
    captain({ id: 'a1', name: 'Ahmed', status: 'ACTIVE' }),
  ]

  it('sorts BUSY first, ACTIVE second, then by name and id without mutating the input', () => {
    const sorted = sortCaptains(rows)
    expect(sorted.map((row) => row.id)).toEqual(['b1', 'a1', 'a2', 'i1'])
    expect(rows.map((row) => row.id)).toEqual(['i1', 'a2', 'b1', 'a1'])
  })

  it('hides toggled statuses and searches by name only', () => {
    expect(filterCaptains(rows, new Set(), '').map((row) => row.id)).toEqual(['b1', 'a1', 'a2', 'i1'])
    expect(filterCaptains(rows, new Set(['ACTIVE']), '').map((row) => row.id)).toEqual(['b1', 'i1'])
    expect(filterCaptains(rows, new Set(), 'ahmed').map((row) => row.id)).toEqual(['a1', 'a2'])
    expect(filterCaptains(rows, new Set(), '  AHMED  ').map((row) => row.id)).toEqual(['a1', 'a2'])
    expect(filterCaptains(rows, new Set(), 'nothing')).toEqual([])
  })

  it('searches Arabic names after trimming', () => {
    const arabic = [captain({ id: 'ar1', name: 'أحمد محمد' }), captain({ id: 'ar2', name: 'محمود علي' })]
    expect(filterCaptains(arabic, new Set(), ' أحمد ').map((row) => row.id)).toEqual(['ar1'])
  })
})

describe('summaryItems, ratingLabel and lastUpdatedText', () => {
  it('orders the strip as active, busy, inactive, no location', () => {
    expect(
      summaryItems({ active: 5, busy: 2, inactive: 3, noLocation: 1, total: 11 }).map((item) => [
        item.key,
        item.label,
        item.count,
        item.status,
      ]),
    ).toEqual([
      ['active', 'نشط', 5, 'ACTIVE'],
      ['busy', 'مشغول', 2, 'BUSY'],
      ['inactive', 'غير نشط', 3, 'INACTIVE'],
      ['noLocation', 'بدون موقع', 1, null],
    ])
  })

  it('formats ratings and the last-updated line safely', () => {
    expect(ratingLabel(4.567)).toBe('4.6')
    expect(ratingLabel(Number.NaN)).toBe('—')
    expect(lastUpdatedText(null)).toBe('لم يتم التحديث بعد')
    expect(lastUpdatedText(new Date(NOW))).toMatch(/^آخر تحديث: /)
    expect(lastUpdatedText(new Date(NOW), 'en')).toMatch(/^Last updated: /)
  })
})
