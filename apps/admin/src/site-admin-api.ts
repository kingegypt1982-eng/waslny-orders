import { API_BASE_URL } from './api-config'

export type SiteLeadType = 'CLIENT' | 'COURIER'
export type SiteLeadStatus = 'NEW' | 'CONTACTED' | 'CONVERTED' | 'REJECTED'

export type SiteSettingsRecord = {
  id?: string
  facebookUrl: string | null
  instagramUrl: string | null
  tiktokUrl: string | null
  whatsappNumber: string | null
  supportEmail: string | null
  updatedAt?: string
}

export type SiteLead = {
  id: string
  type: SiteLeadType
  name: string
  phone: string
  city: string
  vehicleType: string | null
  notes: string | null
  consent: boolean
  status: SiteLeadStatus
  adminNote: string | null
  createdAt: string
  updatedAt: string
}

export type SiteLeadsResponse = {
  items: SiteLead[]
  total: number
  take: number
  skip: number
}

export type SiteSettingsForm = {
  facebookUrl: string
  instagramUrl: string
  tiktokUrl: string
  whatsappNumber: string
  supportEmail: string
}

export const LEAD_STATUSES: SiteLeadStatus[] = ['NEW', 'CONTACTED', 'CONVERTED', 'REJECTED']
export const LEAD_TYPES: SiteLeadType[] = ['CLIENT', 'COURIER']

const STATUS_LABELS: Record<SiteLeadStatus, string> = {
  NEW: 'New',
  CONTACTED: 'Contacted',
  CONVERTED: 'Converted',
  REJECTED: 'Rejected',
}

const TYPE_LABELS: Record<SiteLeadType, string> = {
  CLIENT: 'Client',
  COURIER: 'Courier',
}

export const leadStatusLabel = (status: string) =>
  STATUS_LABELS[status as SiteLeadStatus] ?? status

export const leadTypeLabel = (type: string) =>
  TYPE_LABELS[type as SiteLeadType] ?? type

export function formFromSettings(settings?: SiteSettingsRecord | null): SiteSettingsForm {
  return {
    facebookUrl: settings?.facebookUrl ?? '',
    instagramUrl: settings?.instagramUrl ?? '',
    tiktokUrl: settings?.tiktokUrl ?? '',
    whatsappNumber: settings?.whatsappNumber ?? '',
    supportEmail: settings?.supportEmail ?? '',
  }
}

export function settingsPayload(form: SiteSettingsForm) {
  const clean = (value: string) => {
    const trimmed = value.trim()
    return trimmed === '' ? null : trimmed
  }
  return {
    facebookUrl: clean(form.facebookUrl),
    instagramUrl: clean(form.instagramUrl),
    tiktokUrl: clean(form.tiktokUrl),
    whatsappNumber: clean(form.whatsappNumber),
    supportEmail: clean(form.supportEmail),
  }
}

const URL_HOSTS: Record<'facebookUrl' | 'instagramUrl' | 'tiktokUrl', string[]> = {
  facebookUrl: ['facebook.com', 'fb.com'],
  instagramUrl: ['instagram.com'],
  tiktokUrl: ['tiktok.com'],
}

/** Client-side mirror of the API rule so the admin gets an instant message. */
export function validateSettingsForm(form: SiteSettingsForm): string {
  for (const field of ['facebookUrl', 'instagramUrl', 'tiktokUrl'] as const) {
    const value = form[field].trim()
    if (!value) continue
    let url: URL
    try {
      url = new URL(value)
    } catch {
      return 'أحد الروابط غير صالح. اكتب الرابط كاملًا مثل https://facebook.com/wasalny.'
    }
    if (url.protocol !== 'https:') return 'يجب أن تبدأ كل الروابط بـ https://.'
    const host = url.hostname.toLowerCase()
    if (!URL_HOSTS[field].some((domain) => host === domain || host.endsWith(`.${domain}`))) {
      return 'أحد الروابط لا يخص النطاق المتوقع (facebook / instagram / tiktok).'
    }
  }
  const whatsapp = form.whatsappNumber.replace(/[^\d]/g, '')
  if (form.whatsappNumber.trim() && (whatsapp.length < 8 || whatsapp.length > 15)) {
    return 'رقم واتساب يجب أن يحتوي على أرقام فقط (8 إلى 15 رقمًا).'
  }
  const email = form.supportEmail.trim()
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return 'البريد الإلكتروني غير صالح.'
  }
  return ''
}

export type LeadsPathFilters = {
  type?: string
  status?: string
  search?: string
  skip?: number
  take?: number
}

export function buildLeadsPath(filters: LeadsPathFilters = {}): string {
  const params = new URLSearchParams()
  if (filters.type) params.set('type', filters.type)
  if (filters.status) params.set('status', filters.status)
  if (filters.search?.trim()) params.set('search', filters.search.trim())
  if (filters.skip) params.set('skip', String(filters.skip))
  if (filters.take) params.set('take', String(filters.take))
  const query = params.toString()
  return `/admin/leads${query ? `?${query}` : ''}`
}

export function phoneDigits(phone: string): string {
  return phone.replace(/[^\d]/g, '')
}

export const telHref = (phone: string) => `tel:${phone}`
export const whatsappHref = (phone: string) => `https://wa.me/${phoneDigits(phone)}`

export class SiteApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export async function siteApi<T>(path: string, init?: RequestInit): Promise<T> {
  const token = localStorage.getItem('wasalny-admin-token')
  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...init?.headers,
      },
    })
  } catch {
    throw new SiteApiError(`Cannot reach the API at ${API_BASE_URL}.`, 0)
  }
  if (response.status === 401) {
    localStorage.removeItem('wasalny-admin-token')
    if (window.location.pathname !== '/login') window.location.assign('/login')
    throw new SiteApiError('Your session has expired.', 401)
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: unknown }
    const message = Array.isArray(body.message)
      ? body.message.join(' ')
      : typeof body.message === 'string'
        ? body.message
        : `Request failed (${response.status})`
    throw new SiteApiError(message, response.status)
  }
  return response.json() as Promise<T>
}

/** The CSV endpoint is protected by a bearer token, so download it via fetch. */
export async function downloadLeadsCsv(filters: LeadsPathFilters = {}): Promise<void> {
  const token = localStorage.getItem('wasalny-admin-token')
  const path = buildLeadsPath(filters).replace('/admin/leads', '/admin/leads/export')
  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
  } catch {
    throw new SiteApiError(`Cannot reach the API at ${API_BASE_URL}.`, 0)
  }
  if (response.status === 401) {
    localStorage.removeItem('wasalny-admin-token')
    if (window.location.pathname !== '/login') window.location.assign('/login')
    throw new SiteApiError('Your session has expired.', 401)
  }
  if (!response.ok) throw new SiteApiError(`Export failed (${response.status})`, response.status)
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'site-leads.csv'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

export function describeLeadError(error: unknown): string {
  if (error instanceof SiteApiError) {
    if (error.status === 404) return 'الطلب غير موجود أو تم حذفه بالفعل.'
    return error.message
  }
  return error instanceof Error ? error.message : 'تعذر تنفيذ العملية.'
}
