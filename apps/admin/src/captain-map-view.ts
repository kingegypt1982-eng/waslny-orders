// Pure helpers for the live captains map. Kept free of React and Leaflet so they
// can be unit tested in isolation (the page imports the map lazily via the
// component module).

export type CaptainMapStatus = 'ACTIVE' | 'BUSY' | 'INACTIVE'
export type CaptainMapInactiveReason = 'OFFLINE' | 'STALE'
export type MapLanguage = 'ar' | 'en'

export type CaptainMapCaptain = {
  id: string
  name: string
  vehicleType: string | null
  rating: number
  status: CaptainMapStatus
  lat: number
  lng: number
  lastSeenAt: string | null
  activeOrderId: string | null
  inactiveReason: CaptainMapInactiveReason | null
}

export type CaptainMapSummary = {
  active: number
  busy: number
  inactive: number
  noLocation: number
  total: number
}

export type CaptainMapResponse = {
  summary: CaptainMapSummary
  captains: CaptainMapCaptain[]
}

export type CaptainMapFocus = {
  id: string
  lat: number
  lng: number
  nonce: number
}

/** Fallback center when the fleet has no usable coordinates: Giza, Egypt. */
export const CAPTAIN_MAP_CENTER = { lat: 30.0131, lng: 31.2089 } as const
export const CAPTAIN_MAP_DEFAULT_ZOOM = 12
export const CAPTAIN_MAP_FOCUS_ZOOM = 16
export const CAPTAIN_MAP_MAX_ZOOM = 19

/** The API caps responses at 500 rows; the page filters that snapshot locally. */
export const CAPTAIN_MAP_PATH = '/admin/captains/map?take=500'
export const CAPTAIN_MAP_REFRESH_MS = 10_000
export const CAPTAIN_MAP_SEARCH_DEBOUNCE_MS = 250
export const CAPTAIN_MAP_MAP_ZOOM_STEP = 15

const STATUS_RANK: Record<CaptainMapStatus, number> = { BUSY: 0, ACTIVE: 1, INACTIVE: 2 }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const nonEmptyString = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null

const nonNegativeInt = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null

const isStatus = (value: unknown): value is CaptainMapStatus =>
  value === 'ACTIVE' || value === 'BUSY' || value === 'INACTIVE'

const isInactiveReason = (value: unknown): value is CaptainMapInactiveReason =>
  value === 'OFFLINE' || value === 'STALE'

/**
 * Map-safe point:
 * - both coordinates must be finite numbers,
 * - inside the valid lat/lng ranges,
 * - and not the (0, 0) placeholder some devices report before a GPS fix.
 */
export function validMapPoint(lat: unknown, lng: unknown): { lat: number; lng: number } | null {
  if (typeof lat !== 'number' || typeof lng !== 'number') return null
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null
  if (lat === 0 && lng === 0) return null
  return { lat, lng }
}

function isoOrNull(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const time = Date.parse(value)
  return Number.isFinite(time) ? new Date(time).toISOString() : null
}

/**
 * Defensive normalisation of the API payload. The server already classifies
 * captains, but the UI must never plot NaN/out-of-range/(0,0) coordinates or
 * render two markers for the same id, even if a proxy or a future API changes
 * the shape.
 */
export function sanitizeCaptainMapResponse(input: unknown): CaptainMapResponse {
  const root = isRecord(input) ? input : {}
  const rawRows = Array.isArray(root.captains) ? root.captains : []
  const byId = new Map<string, CaptainMapCaptain>()

  for (const raw of rawRows) {
    if (!isRecord(raw)) continue
    const id = nonEmptyString(raw.id)
    const name = nonEmptyString(raw.name)
    const point = validMapPoint(raw.lat, raw.lng)
    if (!id || !name || !point || byId.has(id)) continue

    const activeOrderId = nonEmptyString(raw.activeOrderId)
    const rawStatus = isStatus(raw.status) ? raw.status : null
    // Active order always wins, exactly like the server-side classifier.
    const status: CaptainMapStatus = activeOrderId
      ? 'BUSY'
      : rawStatus === 'BUSY' || !rawStatus
        ? 'INACTIVE'
        : rawStatus
    const inactiveReason =
      status === 'INACTIVE' && isInactiveReason(raw.inactiveReason) ? raw.inactiveReason : null
    const rating = typeof raw.rating === 'number' && Number.isFinite(raw.rating) ? raw.rating : 0

    byId.set(id, {
      id,
      name,
      vehicleType: nonEmptyString(raw.vehicleType),
      rating,
      status,
      lat: point.lat,
      lng: point.lng,
      lastSeenAt: isoOrNull(raw.lastSeenAt),
      activeOrderId,
      inactiveReason,
    })
  }

  const captains = [...byId.values()]
  const summaryRecord = isRecord(root.summary) ? root.summary : {}
  // The API summary is fleet-wide and unaffected by `take`, so prefer it when
  // present; fall back to the validated rows if a proxy drops or mangles it.
  const active = nonNegativeInt(summaryRecord.active) ?? captains.filter((row) => row.status === 'ACTIVE').length
  const busy = nonNegativeInt(summaryRecord.busy) ?? captains.filter((row) => row.status === 'BUSY').length
  const inactive = nonNegativeInt(summaryRecord.inactive) ?? captains.filter((row) => row.status === 'INACTIVE').length
  const noLocation = nonNegativeInt(summaryRecord.noLocation) ?? 0

  return {
    summary: { active, busy, inactive, noLocation, total: active + busy + inactive + noLocation },
    captains,
  }
}

/** BUSY first, then ACTIVE, then INACTIVE; ties broken by name then id. */
export function sortCaptains(rows: readonly CaptainMapCaptain[]): CaptainMapCaptain[] {
  return [...rows].sort((a, b) => {
    const byStatus = STATUS_RANK[a.status] - STATUS_RANK[b.status]
    if (byStatus !== 0) return byStatus
    const byName = a.name.localeCompare(b.name, 'ar')
    return byName !== 0 ? byName : a.id.localeCompare(b.id)
  })
}

/** Status toggles and the debounced name search only affect the visible list. */
export function filterCaptains(
  rows: readonly CaptainMapCaptain[],
  hidden: ReadonlySet<CaptainMapStatus>,
  query: string,
): CaptainMapCaptain[] {
  const needle = query.trim().toLocaleLowerCase('ar')
  return sortCaptains(
    rows.filter((row) => {
      if (hidden.has(row.status)) return false
      if (!needle) return true
      return row.name.toLocaleLowerCase('ar').includes(needle)
    }),
  )
}

const AR_STATUS: Record<CaptainMapStatus, string> = {
  ACTIVE: 'نشط',
  BUSY: 'مشغول',
  INACTIVE: 'غير نشط',
}

const EN_STATUS: Record<CaptainMapStatus, string> = {
  ACTIVE: 'Active',
  BUSY: 'Busy',
  INACTIVE: 'Inactive',
}

/** Full status label used in popups and list rows. */
export function captainStatusLabel(
  status: CaptainMapStatus,
  reason: CaptainMapInactiveReason | null,
  language: MapLanguage = 'ar',
): string {
  if (status !== 'INACTIVE') return language === 'ar' ? AR_STATUS[status] : EN_STATUS[status]
  if (reason === 'OFFLINE') return language === 'ar' ? 'غير نشط: غير متصل' : 'Inactive: offline'
  if (reason === 'STALE') return language === 'ar' ? 'غير نشط: آخر موقع قديم' : 'Inactive: stale location'
  return language === 'ar' ? AR_STATUS.INACTIVE : EN_STATUS.INACTIVE
}

/** Short label used by the summary chips. */
export function captainStatusShortLabel(status: CaptainMapStatus, language: MapLanguage = 'ar'): string {
  return language === 'ar' ? AR_STATUS[status] : EN_STATUS[status]
}

const VEHICLE_AR: Record<string, string> = {
  BIKE: 'دراجة نارية',
  MOTORCYCLE: 'دراجة نارية',
  MOTORBIKE: 'دراجة نارية',
  SCOOTER: 'سكوتر',
  CAR: 'سيارة',
  SEDAN: 'سيارة',
  VAN: 'فان',
  TRUCK: 'شاحنة',
  TRICYCLE: 'توك توك',
  TUKTUK: 'توك توك',
  'TUK-TUK': 'توك توك',
}

const VEHICLE_EN: Record<string, string> = {
  BIKE: 'Motorcycle',
  MOTORCYCLE: 'Motorcycle',
  MOTORBIKE: 'Motorcycle',
  SCOOTER: 'Scooter',
  CAR: 'Car',
  SEDAN: 'Car',
  VAN: 'Van',
  TRUCK: 'Truck',
  TRICYCLE: 'Tricycle',
  TUKTUK: 'Tricycle',
  'TUK-TUK': 'Tricycle',
}

/** Registration stores free text (BIKE, Motorcycle, Van…), so normalise it. */
export function vehicleTypeLabel(value: string | null | undefined, language: MapLanguage = 'ar'): string {
  const trimmed = value?.trim()
  if (!trimmed) return language === 'ar' ? 'غير محدد' : 'Not specified'
  const key = trimmed.toUpperCase().replaceAll(' ', '_')
  const dictionary = language === 'ar' ? VEHICLE_AR : VEHICLE_EN
  return dictionary[key] ?? trimmed
}

export function ratingLabel(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(1) : '—'
}

function arabicRelative(n: number, unit: 'second' | 'minute' | 'hour' | 'day'): string {
  if (n === 1) {
    const singular = { second: 'ثانية', minute: 'دقيقة', hour: 'ساعة', day: 'يوم' }[unit]
    return `منذ ${singular}`
  }
  if (n === 2) {
    const dual = { second: 'ثانيتين', minute: 'دقيقتين', hour: 'ساعتين', day: 'يومين' }[unit]
    return `منذ ${dual}`
  }
  const plural = {
    second: n <= 10 ? 'ثوانٍ' : 'ثانية',
    minute: n <= 10 ? 'دقائق' : 'دقيقة',
    hour: n <= 10 ? 'ساعات' : 'ساعة',
    day: n <= 10 ? 'أيام' : 'يوماً',
  }[unit]
  return `منذ ${n} ${plural}`
}

function englishRelative(n: number, unit: 'second' | 'minute' | 'hour' | 'day'): string {
  return `${n} ${unit}${n === 1 ? '' : 's'} ago`
}

/**
 * "منذ 3 دقائق" / "3 minutes ago". A future or just-arrived heartbeat reads
 * "الآن" / "just now" instead of a negative duration.
 */
export function relativeTime(
  value: string | null | undefined,
  now: number | Date = Date.now(),
  language: MapLanguage = 'ar',
): string {
  if (!value) return language === 'ar' ? 'غير معروف' : 'Unknown'
  const time = Date.parse(value)
  if (!Number.isFinite(time)) return language === 'ar' ? 'غير معروف' : 'Unknown'
  const nowMs = now instanceof Date ? now.getTime() : now
  const diffMs = Math.max(0, nowMs - time)
  const minutes = Math.floor(diffMs / 60_000)
  const hours = Math.floor(diffMs / 3_600_000)
  const days = Math.floor(diffMs / 86_400_000)

  if (diffMs < 10_000) return language === 'ar' ? 'الآن' : 'just now'
  if (minutes < 1) {
    const seconds = Math.max(1, Math.floor(diffMs / 1_000))
    return language === 'ar' ? arabicRelative(seconds, 'second') : englishRelative(seconds, 'second')
  }
  if (hours < 1) return language === 'ar' ? arabicRelative(minutes, 'minute') : englishRelative(minutes, 'minute')
  if (days < 1) return language === 'ar' ? arabicRelative(hours, 'hour') : englishRelative(hours, 'hour')
  return language === 'ar' ? arabicRelative(days, 'day') : englishRelative(days, 'day')
}

/** "آخر تحديث: 14:03:21" — the clock only, never coordinates. */
export function lastUpdatedText(value: Date | null, language: MapLanguage = 'ar'): string {
  if (!value) return language === 'ar' ? 'لم يتم التحديث بعد' : 'Not updated yet'
  const clock = value.toLocaleTimeString(language === 'ar' ? 'ar-EG' : 'en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  return language === 'ar' ? `آخر تحديث: ${clock}` : `Last updated: ${clock}`
}

export type SummaryItem = {
  key: 'active' | 'busy' | 'inactive' | 'noLocation'
  label: string
  count: number
  status: CaptainMapStatus | null
}

/** Order matches the requested strip: active, busy, inactive, no location. */
export function summaryItems(summary: CaptainMapSummary, language: MapLanguage = 'ar'): SummaryItem[] {
  if (language === 'ar') {
    return [
      { key: 'active', label: 'نشط', count: summary.active, status: 'ACTIVE' },
      { key: 'busy', label: 'مشغول', count: summary.busy, status: 'BUSY' },
      { key: 'inactive', label: 'غير نشط', count: summary.inactive, status: 'INACTIVE' },
      { key: 'noLocation', label: 'بدون موقع', count: summary.noLocation, status: null },
    ]
  }
  return [
    { key: 'active', label: 'Active', count: summary.active, status: 'ACTIVE' },
    { key: 'busy', label: 'Busy', count: summary.busy, status: 'BUSY' },
    { key: 'inactive', label: 'Inactive', count: summary.inactive, status: 'INACTIVE' },
    { key: 'noLocation', label: 'No location', count: summary.noLocation, status: null },
  ]
}
