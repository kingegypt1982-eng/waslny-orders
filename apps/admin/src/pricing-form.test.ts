import { describe, expect, it } from 'vitest'
import {
  PRICING_FIELDS,
  buildPricingPayload,
  describeApiSaveError,
  fieldLabel,
  formFromSettings,
  normalizeNumericInput,
  validatePricingForm,
} from './pricing-form'

const validForm = () => formFromSettings({
  basePrice: '30.00', pricePerKm: '8.00', commissionPercent: '10.00', minimumWalletBalance: '0.00',
  minTopUpAmount: '50.00', maxTopUpAmount: '10000.00', paymentFeePercent: '2.50', paymentFeeFixed: '0.00',
  manualCreditMaxAmount: '200.00', advanceMaxOpenTotal: '400.00', commissionRefundDelayHours: '24',
  advanceMinCompletedTrips: '35', advanceRequiresTopUp: false,
  captainReleaseRefundDelayed: false,
  id: 'default', updatedAt: '2026-01-01', currency: 'EGP', minRadiusKm: '0.50', maxRadiusKm: '15.00',
})

describe('pricing form payload', () => {
  it('sends only UpdatePricingDto fields as real numbers', () => {
    const payload = buildPricingPayload(validForm())
    expect(Object.keys(payload).sort()).toEqual([...PRICING_FIELDS.map((field) => field.key), 'advanceRequiresTopUp', 'captainReleaseRefundDelayed'].sort())
    expect(Object.values(payload).every((value) => typeof value === 'number' || typeof value === 'boolean')).toBe(true)
    expect(payload.basePrice).toBe(30)
    expect(payload.paymentFeePercent).toBe(2.5)
    expect(payload).not.toHaveProperty('id')
    expect(payload).not.toHaveProperty('updatedAt')
    expect(payload).not.toHaveProperty('currency')
    expect(payload).not.toHaveProperty('minRadiusKm')
    expect(payload).not.toHaveProperty('maxRadiusKm')
    expect(payload.manualCreditMaxAmount).toBe(200)
    expect(payload.advanceMaxOpenTotal).toBe(400)
    expect(payload.advanceMinCompletedTrips).toBe(35)
    expect(payload.advanceRequiresTopUp).toBe(false)
    expect(payload.commissionRefundDelayHours).toBe(24)
    expect(payload.captainReleaseRefundDelayed).toBe(false)
  })

  it('normalizes Arabic-Indic digits and Arabic separators', () => {
    expect(normalizeNumericInput('١٢٣٤٫٥٦')).toBe('1234.56')
    expect(normalizeNumericInput('١٢٣٤٥')).toBe('12345')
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
    expect(errors.basePrice).toBeTruthy()
    expect(errors.commissionPercent).toBeTruthy()
    expect(errors.paymentFeePercent).toContain('20')
  })

  it('requires a whole non-negative number of completed trips', () => {
    const form = validForm()
    expect(validatePricingForm({ ...form, advanceMinCompletedTrips: '0' })).toEqual({})
    expect(validatePricingForm({ ...form, advanceMinCompletedTrips: '1.5' }).advanceMinCompletedTrips)
      .toContain('صحيحًا')
    expect(validatePricingForm({ ...form, advanceMinCompletedTrips: '-1' }).advanceMinCompletedTrips)
      .toContain('الحد الأدنى 0')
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
      'Company commission (نسبة الشركة): الحد الأقصى 100',
    ])
    expect(lines.join(' ')).not.toContain('conforming to the specified constraints')
  })
})

describe('advance limit labelling', () => {
  it('spells out that manualCreditMaxAmount is the single-advance limit', () => {
    const label = fieldLabel('manualCreditMaxAmount')
    expect(label).toContain('Max per single advance')
    expect(label).toContain('حد السلفة الواحدة')
    expect(label).not.toContain('Manual credit max per operation')
  })
})
