import { describe, expect, it } from 'vitest'
import {
  activeSosCount,
  buildSosPath,
  isValidEmergencyNumber,
  newActiveIds,
  sosActionError,
  sosMapUrl,
  sosStatusLabel,
  validateEmergencyNumbers,
  type SosRow,
} from './sos-view'

const row = (id: string, status: SosRow['status']): SosRow => ({
  id,
  status,
  latitude: 30.1,
  longitude: 31.2,
  accuracy: 5,
  note: null,
  createdAt: '2026-01-01T00:00:00Z',
  acknowledgedAt: null,
  resolvedAt: null,
  resolutionNote: null,
})

describe('sos-view', () => {
  it('builds list paths with and without a status filter', () => {
    expect(buildSosPath('ALL', 50)).toBe('/admin/sos?limit=50')
    expect(buildSosPath('ACTIVE', 10)).toBe('/admin/sos?limit=10&status=ACTIVE')
  })

  it('maps coordinates to a Google Maps link and rejects missing GPS', () => {
    expect(sosMapUrl(30.1, 31.2)).toBe('https://www.google.com/maps?q=30.1,31.2')
    expect(sosMapUrl(null, 31.2)).toBeNull()
    expect(sosMapUrl(Number.NaN, 31.2)).toBeNull()
  })

  it('accepts only 2-15 digit emergency numbers', () => {
    expect(isValidEmergencyNumber('122')).toBe(true)
    expect(isValidEmergencyNumber(' 123 ')).toBe(true)
    expect(isValidEmergencyNumber('12')).toBe(true)
    expect(isValidEmergencyNumber('1')).toBe(false)
    expect(isValidEmergencyNumber('+122')).toBe(false)
    expect(isValidEmergencyNumber('12a')).toBe(false)
    expect(validateEmergencyNumbers('122', '123')).toBeNull()
    expect(validateEmergencyNumbers('abc', '123')).toContain('number 1')
    expect(validateEmergencyNumbers('122', '')).toContain('number 2')
  })

  it('counts active alerts and detects newly arrived ones', () => {
    const rows = [row('a', 'ACTIVE'), row('b', 'RESOLVED'), row('c', 'ACTIVE')]
    expect(activeSosCount(rows)).toBe(2)
    expect(newActiveIds(rows, new Set(['a']))).toEqual(['c'])
    expect(newActiveIds(rows, new Set(['a', 'c']))).toEqual([])
  })

  it('labels statuses and describes API errors', () => {
    expect(sosStatusLabel('FALSE_ALARM')).toBe('False alarm')
    expect(sosActionError(403)).toContain('administrator')
    expect(sosActionError(500, 'Boom')).toBe('Boom')
  })
})
