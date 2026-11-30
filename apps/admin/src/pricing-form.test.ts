import { describe, expect, it } from 'vitest'
import {
  PRICING_FIELDS,
  buildPricingPayload,
  describeApiSaveError,
  formFromSettings,
  normalizeNumericInput,
  validatePricingForm,
} from './pricing-form'

const validForm = () => formFromSettings({
  basePrice: '30.00', pricePerKm: '8.00', commissionPercent: '10.00', minimumWalletBalance: '0.00',
  minTopUpAmount: '50.00', maxTopUpAmount: '10000.00', paymentFeePercent: '2.50', paymentFeeFixed: '0.00',
  id: 'default', updatedAt: '2026-01-01', currency: 'EGP', minRadiusKm: '0.50', maxRadiusKm: '15.00',
})

describe('pricing form payload', () => {
  it('sends only UpdatePricingDto fields as real numbers', () => {
    const payload = buildPricingPayload(validForm())
    expect(Object.keys(payload).sort()).toEqual(PRICING_FIELDS.map((field) => field.key).sort())
    expect(Object.values(payload).every((value) => typeof value === 'number')).toBe(true)
    expect(payload.basePrice).toBe(30)
    expect(payload.paymentFeePercent).toBe(2.5)
    expect(payload).not.toHaveProperty('id')
    expect(payload).not.toHaveProperty('updatedAt')
    expect(payload).not.toHaveProperty('currency')
    expect(payload).not.toHaveProperty('minRadiusKm')
    expect(payload).not.toHaveProperty('maxRadiusKm')
  })

  it('normalizes Arabic-Indic digits and Arabic separators', () => {
    expect(normalizeNumericInput('١٢٣٤٫٥٦')).toBe('1234.56')
    expect(normalizeNumericInput('۱۲٬۳۴۵')).toBe('12345')
    const form = validForm()
    form.basePrice = '٣٥٫٥'
    expect(buildPricingPayload(form).basePrice).toBe(35.5)
    expect(validatePricingForm(form)).toEqual({})
  })

  it('rejects empty, non-numeric and out-of-range values before sending', () => {
    const form = validForm()
    form.basePrice = ''
    form.commissionPercent = 'abc'
    form.paymentFeePercent = '25'
    const errors = validatePricingForm(form)
    expect(errors.basePrice).toBe('القيمة مطلوبة.')
    expect(errors.commissionPercent).toContain('رقمًا صالحًا')
    expect(errors.paymentFeePercent).toBe('الحد الأعلى 20.')
  })
})

describe('pricing save error summary', () => {
  it('turns Nest validation messages into short field-labelled lines', () => {
    const lines = describeApiSaveError({
      details: [
        'property id should not exist',
        'property minRadiusKm should not exist',
        'basePrice must be a number conforming to the specified constraints',
        'commissionPercent must be less than or equal to 100',
      ],
    })
    expect(lines).toEqual([
      'Record id (معرّف السجل): حقل غير مسموح في التحديث',
      'Minimum search radius (أقل نطاق بحث): حقل غير مسموح في التحديث',
      'Base price (السعر الأساسي): يجب أن يكون رقمًا',
      'Company commission (نسبة الشركة): الحد الأعلى 100',
    ])
    expect(lines.join(' ')).not.toContain('conforming to the specified constraints')
  })
})
