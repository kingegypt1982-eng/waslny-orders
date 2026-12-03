export type SosStatus = 'ACTIVE' | 'ACKNOWLEDGED' | 'RESOLVED' | 'FALSE_ALARM'

export type SosRow = {
  id: string
  status: SosStatus
  latitude: number | null
  longitude: number | null
  accuracy: number | null
  note: string | null
  createdAt: string
  acknowledgedAt: string | null
  resolvedAt: string | null
  resolutionNote: string | null
  user?: { id: string; name: string; phone: string | null } | null
  order?: { id: string; reference: string; status: string } | null
}

export type SosListResponse = {
  items: SosRow[]
  nextCursor: string | null
}

export const SOS_FILTERS = ['ALL', 'ACTIVE', 'ACKNOWLEDGED', 'RESOLVED', 'FALSE_ALARM'] as const
export type SosFilter = (typeof SOS_FILTERS)[number]

export function buildSosPath(filter: SosFilter, limit = 50): string {
  const query = new URLSearchParams({ limit: String(limit) })
  if (filter !== 'ALL') query.set('status', filter)
  return `/admin/sos?${query.toString()}`
}

export function sosStatusLabel(status: string): string {
  switch (status) {
    case 'ACTIVE':
      return 'Active'
    case 'ACKNOWLEDGED':
      return 'Acknowledged'
    case 'RESOLVED':
      return 'Resolved'
    case 'FALSE_ALARM':
      return 'False alarm'
    default:
      return status
  }
}

/** Google Maps link for the alert coordinates, or null when GPS was missing. */
export function sosMapUrl(latitude: number | null, longitude: number | null): string | null {
  if (latitude === null || longitude === null) return null
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null
  return `https://www.google.com/maps?q=${latitude},${longitude}`
}

export function isValidEmergencyNumber(value: string): boolean {
  return /^[0-9]{2,15}$/.test(value.trim())
}

/** Returns a field error, or null when both numbers are valid. */
export function validateEmergencyNumbers(first: string, second: string): string | null {
  if (!isValidEmergencyNumber(first)) {
    return 'Emergency number 1 must contain 2-15 digits only.'
  }
  if (!isValidEmergencyNumber(second)) {
    return 'Emergency number 2 must contain 2-15 digits only.'
  }
  return null
}

export function activeSosCount(rows: SosRow[]): number {
  return rows.filter((row) => row.status === 'ACTIVE').length
}

/** Ids that are ACTIVE and were not present in the previous poll. */
export function newActiveIds(rows: SosRow[], seen: Set<string>): string[] {
  return rows
    .filter((row) => row.status === 'ACTIVE' && !seen.has(row.id))
    .map((row) => row.id)
}

export function sosActionError(status: number, message?: string): string {
  if (status === 401) return 'Your session has expired. Sign in again.'
  if (status === 403) return 'Only an administrator can perform this action.'
  if (status === 404) return 'This SOS alert no longer exists.'
  return message || `Request failed (${status}).`
}

export function formatSosTime(value: string): string {
  return new Date(value).toLocaleString()
}
