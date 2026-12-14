import { describe, expect, it } from 'vitest'
import {
  defaultMessageCategory,
  defaultMessageSubject,
  normalizeEgyptianPhone,
  validateMessageDraft,
  whatsappLink,
} from './messaging'

describe('normalizeEgyptianPhone', () => {
  it('converts local 01x numbers to the 20 country code', () => {
    expect(normalizeEgyptianPhone('01012345678')).toBe('201012345678')
    expect(normalizeEgyptianPhone('011 2345 6789')).toBe('201123456789')
    expect(normalizeEgyptianPhone('012-3456-7890')).toBe('201234567890')
    expect(normalizeEgyptianPhone('01512345678')).toBe('201512345678')
  })

  it('accepts +20, 20 and 0020 prefixes', () => {
    expect(normalizeEgyptianPhone('+201012345678')).toBe('201012345678')
    expect(normalizeEgyptianPhone('+20 101 234 5678')).toBe('201012345678')
    expect(normalizeEgyptianPhone('201012345678')).toBe('201012345678')
    expect(normalizeEgyptianPhone('00201012345678')).toBe('201012345678')
  })

  it('accepts a local number without the leading zero', () => {
    expect(normalizeEgyptianPhone('1012345678')).toBe('201012345678')
  })

  it('rejects empty, landline and malformed numbers', () => {
    expect(normalizeEgyptianPhone(null)).toBeNull()
    expect(normalizeEgyptianPhone('')).toBeNull()
    expect(normalizeEgyptianPhone('0223456789')).toBeNull()
    expect(normalizeEgyptianPhone('0101234')).toBeNull()
    expect(normalizeEgyptianPhone('+2012345')).toBeNull()
    expect(normalizeEgyptianPhone('not a phone')).toBeNull()
  })

  it('builds a wa.me link only for valid numbers', () => {
    expect(whatsappLink('01012345678')).toBe('https://wa.me/201012345678')
    expect(whatsappLink('0223456789')).toBeNull()
  })
})

describe('message composer defaults and validation', () => {
  it('uses an order subject and TRIP category for an order message', () => {
    expect(defaultMessageSubject('ORD-42')).toBe('بخصوص الطلب ORD-42')
    expect(defaultMessageCategory(true)).toBe('TRIP')
  })

  it('starts empty with OTHER for a general message', () => {
    expect(defaultMessageSubject()).toBe('')
    expect(defaultMessageCategory(false)).toBe('OTHER')
  })

  it('applies the API length limits after trimming', () => {
    expect(validateMessageDraft({ subject: '  ab  ', message: 'hi', category: 'OTHER' }).subject).toBeTruthy()
    expect(validateMessageDraft({ subject: 'abc', message: '   ', category: 'OTHER' }).message).toBeTruthy()
    expect(validateMessageDraft({ subject: 'x'.repeat(121), message: 'hi', category: 'OTHER' }).subject).toBeTruthy()
    expect(validateMessageDraft({ subject: 'x'.repeat(120), message: 'x'.repeat(2000), category: 'OTHER' })).toEqual({})
  })
})
