import { describe, expect, it } from 'vitest'
import {
  buildLeadsPath,
  formFromSettings,
  leadStatusLabel,
  leadTypeLabel,
  phoneDigits,
  settingsPayload,
  telHref,
  validateSettingsForm,
  whatsappHref,
} from './site-admin-api'

const emptyForm = {
  facebookUrl: '',
  instagramUrl: '',
  tiktokUrl: '',
  whatsappNumber: '',
  supportEmail: '',
}

describe('site admin helpers', () => {
  it('maps a missing settings row to an empty form', () => {
    expect(formFromSettings(null)).toEqual(emptyForm)
  })

  it('trims payload values and sends null for empty fields', () => {
    expect(
      settingsPayload({
        facebookUrl: '  https://facebook.com/wasalny  ',
        instagramUrl: '',
        tiktokUrl: '   ',
        whatsappNumber: ' +201012345678 ',
        supportEmail: ' hello@wasalny.app ',
      }),
    ).toEqual({
      facebookUrl: 'https://facebook.com/wasalny',
      instagramUrl: null,
      tiktokUrl: null,
      whatsappNumber: '+201012345678',
      supportEmail: 'hello@wasalny.app',
    })
  })

  it('accepts valid settings and rejects http/wrong hosts/bad contact data', () => {
    expect(
      validateSettingsForm({
        facebookUrl: 'https://facebook.com/wasalny',
        instagramUrl: 'https://www.instagram.com/wasalny',
        tiktokUrl: 'https://tiktok.com/@wasalny',
        whatsappNumber: '+20 101 234 5678',
        supportEmail: 'support@wasalny.app',
      }),
    ).toBe('')

    expect(validateSettingsForm({ ...emptyForm, facebookUrl: 'http://facebook.com/x' })).toContain('https')
    expect(validateSettingsForm({ ...emptyForm, facebookUrl: 'https://evil.example/x' })).toContain('النطاق')
    expect(validateSettingsForm({ ...emptyForm, whatsappNumber: '12' })).toContain('واتساب')
    expect(validateSettingsForm({ ...emptyForm, supportEmail: 'nope' })).toContain('البريد')
  })

  it('builds encoded filter paths and omits empty values', () => {
    expect(buildLeadsPath()).toBe('/admin/leads')
    expect(buildLeadsPath({ type: 'COURIER', status: 'NEW', search: ' Ali ', skip: 25, take: 25 })).toBe(
      '/admin/leads?type=COURIER&status=NEW&search=Ali&skip=25&take=25',
    )
    expect(buildLeadsPath({ search: 'a&b' })).toBe('/admin/leads?search=a%26b')
  })

  it('builds call/WhatsApp links and labels', () => {
    expect(phoneDigits('+20 (101) 234-5678')).toBe('201012345678')
    expect(telHref('+201012345678')).toBe('tel:+201012345678')
    expect(whatsappHref('+20 101 234 5678')).toBe('https://wa.me/201012345678')
    expect(leadStatusLabel('CONTACTED')).toBe('Contacted')
    expect(leadTypeLabel('COURIER')).toBe('Courier')
    expect(leadStatusLabel('UNKNOWN')).toBe('UNKNOWN')
  })
})
