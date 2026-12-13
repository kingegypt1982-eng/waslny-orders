export type ReferralSettings = {
  id: string
  enabled: boolean
  rewardAmount: string | number
  qualifyingTrips: number
  maxRewardsPerCaptain: number | null
  activatedAt: string | null
  updatedAt: string | null
}

export type ReferralRewardRow = {
  id: string
  amount: string | number
  status: 'PENDING' | 'PAID' | 'CAPPED'
  createdAt: string
  paidAt: string | null
}

export type ReferralRow = {
  id: string
  referralCode: string
  status: 'PENDING' | 'QUALIFIED' | 'VOID'
  createdAt: string
  qualifiedAt: string | null
  voidedAt?: string | null
  voidReason?: string | null
  referrer?: { id: string; name: string; email: string } | null
  referredCaptain?: { id: string; name: string; email: string } | null
  reward?: ReferralRewardRow | null
}

export type ReferralOverview = {
  settings: ReferralSettings
  stats: {
    total: number
    pending: number
    qualified: number
    voided: number
    paidRewards: number
    totalPaidAmount: number
    activeReferrers: number
  }
  recent: ReferralRow[]
  topReferrers: {
    referrerId: string
    referrer: { id: string; name: string; email: string } | null
    rewardCount: number
    totalAmount: number
  }[]
}

export const referralMoney = (value: unknown) => `${Number(value ?? 0).toFixed(2)} جنيه`

export const referralDate = (value: string | null | undefined) =>
  value ? new Date(value).toLocaleDateString('ar-EG', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'

export const referralStatusLabel = (status: ReferralRow['status'] | ReferralRewardRow['status']) => {
  switch (status) {
    case 'PENDING':
      return 'قيد الانتظار'
    case 'QUALIFIED':
      return 'مؤهّلة'
    case 'VOID':
      return 'ملغاة'
    case 'PAID':
      return 'مدفوعة'
    case 'CAPPED':
      return 'تجاوزت السقف'
    default:
      return status
  }
}
