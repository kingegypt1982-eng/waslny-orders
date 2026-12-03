/**
 * Keys mirror UpdatePricingDto in apps/api/src/admin/dto/update-pricing.dto.ts.
 * Only these fields are sent by the Pricing page; Prisma metadata such as id,
 * updatedAt, currency and the read-only search radius is deliberately excluded.
 */
export const PRICING_FIELDS = [
  { key: 'basePrice', label: 'Base price (السعر الأساسي)', min: 0 },
  { key: 'pricePerKm', label: 'Price per kilometre (سعر الكيلومتر)', min: 0 },
  { key: 'commissionPercent', label: 'Company commission (نسبة الشركة)', min: 0, max: 100 },
  { key: 'minimumWalletBalance', label: 'Minimum wallet balance (الحد الأدنى للمحفظة)', min: 0 },
  { key: 'minTopUpAmount', label: 'Minimum top-up (أقل شحن)', min: 1 },
  { key: 'maxTopUpAmount', label: 'Maximum top-up (أقصى شحن)', min: 1 },
  { key: 'paymentFeePercent', label: 'Payment fee % (نسبة رسوم الدفع)', min: 0, max: 20 },
  { key: 'paymentFeeFixed', label: 'Fixed payment fee (رسوم دفع ثابتة)', min: 0 },
  { key: 'manualCreditMaxAmount', label: 'Max per single advance — manual credit limit (حد السلفة الواحدة)', min: 0 },
  { key: 'advanceMaxOpenTotal', label: 'Max open advances per captain (أقصى سلف مفتوحة للمندوب)', min: 0 },
  { key: 'advanceMinCompletedTrips', label: 'Minimum completed trips for advance eligibility (أقل عدد رحلات مكتملة لأهلية السلفة)', min: 0, max: 10000, integer: true },
  { key: 'commissionRefundDelayHours', label: 'Commission refund delay hours (مهلة استرداد العمولة بالساعات)', min: 0, max: 168, integer: true },
] as const;

export type PricingFieldKey = (typeof PRICING_FIELDS)[number]['key']
export type PricingForm = Record<PricingFieldKey, string> & {
  captainReleaseRefundDelayed: boolean
  advanceRequiresTopUp: boolean
}
export type PricingPayload = Record<PricingFieldKey, number> & {
  captainReleaseRefundDelayed: boolean
  advanceRequiresTopUp: boolean
}
export type FieldErrors = Partial<Record<PricingFieldKey, string>>

export function fieldLabel(key: PricingFieldKey): string {
  return PRICING_FIELDS.find((field) => field.key === key)?.label ?? key
}

/** Accepts Arabic-Indic digits and Arabic decimal/thousands separators. */
export function normalizeNumericInput(value: unknown): string {
  if (value === null || value === undefined) return ''
  return String(value)
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06F0))
    .replace(/٫/g, '.')
    .replace(/[٬,\s\u00a0]/g, '')
}

export function formFromSettings(data: Record<string, unknown> | null | undefined): PricingForm {
  const form = {} as PricingForm
  for (const field of PRICING_FIELDS) {
    form[field.key] = normalizeNumericInput(data?.[field.key])
  }
  form.captainReleaseRefundDelayed = Boolean(data?.captainReleaseRefundDelayed)
  form.advanceRequiresTopUp = Boolean(data?.advanceRequiresTopUp)
  return form
}

export function validatePricingForm(form: PricingForm): FieldErrors {
  const errors: FieldErrors = {}
  for (const field of PRICING_FIELDS) {
    const value = normalizeNumericInput(form[field.key]).trim()
    if (value === '') {
      errors[field.key] = 'القيمة مطلوبة.'
      continue
    }
    if (!/^-?\d+(?:\.\d+)?$/.test(value)) {
      errors[field.key] = 'أدخل رقمًا صالحًا (مثال: 12.5).'
      continue
    }
    const number = Number(value)
    if (!Number.isFinite(number)) {
      errors[field.key] = 'أدخل رقمًا صالحًا.'
    } else if ('integer' in field && field.integer && !Number.isInteger(number)) {
      errors[field.key] = 'أدخل رقمًا صحيحًا.'
    } else if (field.min !== undefined && number < field.min) {
      errors[field.key] = `الحد الأدنى ${field.min}.`
    } else if ('max' in field && field.max !== undefined && number > field.max) {
      errors[field.key] = `الحد الأقصى ${field.max}.`
    }
  }
  return errors
}

/** Returns only DTO fields, always as real JS numbers/boolean. */
export function buildPricingPayload(form: PricingForm): PricingPayload {
  const payload = {} as PricingPayload
  for (const field of PRICING_FIELDS) {
    const raw = normalizeNumericInput(form[field.key]).trim()
    payload[field.key] = 'integer' in field && field.integer ? Math.trunc(Number(raw)) : Number(raw)
  }
  payload.captainReleaseRefundDelayed = Boolean(form.captainReleaseRefundDelayed)
  payload.advanceRequiresTopUp = Boolean(form.advanceRequiresTopUp)
  return payload
}

const ERROR_LABELS: Record<string, string> = {
  ...Object.fromEntries(PRICING_FIELDS.map((field) => [field.key, field.label])),
  captainReleaseRefundDelayed: 'Delay captain release refund (تأجيل استرداد عمولة release)',
  advanceRequiresTopUp: 'Require a successful top-up (شرط شحن الرصيد مرة واحدة)',
  id: 'Record id (معرّف السجل)',
  updatedAt: 'Updated at (تاريخ التحديث)',
  currency: 'Currency (العملة)',
  minRadiusKm: 'Minimum search radius (أقل نطاق بحث)',
  maxRadiusKm: 'Maximum search radius (أقصى نطاق بحث)',
}

function friendlyReason(message: string): string {
  if (/should not exist/.test(message)) return 'حقل غير مسموح في التحديث'
  if (/must be a number|must be a number string/.test(message)) return 'يجب أن يكون رقمًا'
  if (/must be an integer number/.test(message)) return 'يجب أن يكون رقمًا صحيحًا'
  if (/must be at least (\d+(?:\.\d+)?)/.test(message)) {
    return `الحد الأدنى ${RegExp.$1}`
  }
  if (/must be less than or equal to (\d+(?:\.\d+)?)/.test(message)) {
    return `الحد الأقصى ${RegExp.$1}`
  }
  if (/must be one of|should be one of/.test(message)) return 'قيمة غير مسموحة'
  return 'قيمة غير صالحة'
}

function messagesFrom(error: unknown): unknown[] {
  const candidate = error as { details?: unknown; response?: unknown; message?: unknown } | null
  const details = candidate?.details ?? candidate?.response
  if (Array.isArray(details)) return details
  if (details && typeof details === 'object' && Array.isArray((details as { message?: unknown }).message)) {
    return (details as { message: unknown[] }).message
  }
  if (Array.isArray(candidate?.message)) return candidate!.message as unknown[]
  return candidate?.message ? [candidate.message] : []
}

/** Turns a long Nest validation array into short, field-labelled lines. */
export function describeApiSaveError(error: unknown): string[] {
  const lines: string[] = []
  for (const entry of messagesFrom(error)) {
    const message = typeof entry === 'string'
      ? entry
      : entry && typeof entry === 'object' && 'message' in entry
        ? String((entry as { message: unknown }).message)
        : ''
    if (!message) continue
    const match = /(?:property\s+)?([A-Za-z][A-Za-z0-9_]*)\s+(?:should|must)/.exec(message)
    const key = match?.[1] ?? ''
    const label = ERROR_LABELS[key] ?? key.replace(/([a-z])([A-Z])/g, '$1 $2')
    const line = label ? `${label}: ${friendlyReason(message)}` : friendlyReason(message)
    if (!lines.includes(line)) lines.push(line)
    if (lines.length === 8) break
  }
  return lines
}