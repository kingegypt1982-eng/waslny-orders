export type WelcomeOfferSettings = {
  id: string
  enabled: boolean
  captainLimit: number
  bonusAmount: string | number
  promoCommissionPercent: string | number
  durationDays: number
  grantedCount: number
  activatedAt: string | null
  updatedAt: string
}

export type WelcomeBonusGrantRow = {
  id: string
  captainId: string
  bonusAmount: string | number
  promoCommissionPercent: string | number
  grantedAt: string
  promoEndsAt: string
  grantedByAdminId: string | null
  captain?: { id: string; name: string; email: string } | null
}

export type WelcomeOfferStats = {
  grantedCount: number
  captainLimit: number
  remaining: number
  totalBonusAmount: number
  activePromoCount: number
}

export type WelcomeOfferOverview = {
  settings: WelcomeOfferSettings
  stats: WelcomeOfferStats
  promoCaptains: WelcomeBonusGrantRow[]
}

export type WelcomeOfferCandidate = {
  id: string
  name: string
  email: string
  phone: string | null
  createdAt: string
  captain?: { vehicleType: string | null; vehiclePlate: string | null; approvedAt: string | null } | null
}

export type WelcomeOfferCandidateList = WelcomeOfferCandidate[]

export const welcomeMoney = (value: unknown) => `${Number(value ?? 0).toFixed(2)} جنيه`
export const welcomePercent = (value: unknown) => `${Number(value ?? 0)}%`
export const welcomeDate = (value: string | null | undefined) =>
  value ? new Date(value).toLocaleDateString('ar-EG', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
