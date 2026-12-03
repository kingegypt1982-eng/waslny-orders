export type AppUpdateSettings = {
  latestVersion: string
  minimumVersion: string
  downloadUrl: string | null
  releaseNotes: string | null
  updatedAt?: string
}

export type AppUpdateAudience = {
  activeCaptains: number
  captainsWithTokens: number
  deviceTokens: number
}

export type AppBroadcastRow = {
  id: string
  sentByAdminId: string
  version: string
  targetedCount: number
  successCount: number
  failureCount: number
  inAppCount: number
  createdAt: string
}

export type AppUpdateOverview = {
  settings: AppUpdateSettings
  audience: AppUpdateAudience
  lastBroadcast: AppBroadcastRow | null
  broadcasts: AppBroadcastRow[]
  cooldown: { cooldownMinutes: number; secondsRemaining: number }
}

export type AppUpdateForm = {
  latestVersion: string
  minimumVersion: string
  downloadUrl: string
  releaseNotes: string
}

export function formFromSettings(settings?: AppUpdateSettings | null): AppUpdateForm {
  return {
    latestVersion: settings?.latestVersion ?? '',
    minimumVersion: settings?.minimumVersion ?? '',
    downloadUrl: settings?.downloadUrl ?? '',
    releaseNotes: settings?.releaseNotes ?? '',
  }
}

export function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value.trim())
    return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password
  } catch {
    return false
  }
}

export function compareVersions(a: string, b: string): number {
  const parts = (value: string) =>
    value
      .trim()
      .replace(/^v/i, '')
      .split('+')[0]
      .split('-')[0]
      .split('.')
      .map((part) => {
        const parsed = Number.parseInt(part, 10)
        return Number.isFinite(parsed) ? parsed : 0
      })
  const left = parts(a)
  const right = parts(b)
  const length = Math.max(left.length, right.length)
  for (let index = 0; index < length; index += 1) {
    const l = left[index] ?? 0
    const r = right[index] ?? 0
    if (l !== r) return l < r ? -1 : 1
  }
  return 0
}

/** A raised minimum forces every captain below it to update. Ask first. */
export function needsMinimumConfirmation(
  currentMinimum: string,
  nextMinimum: string,
): boolean {
  if (!currentMinimum.trim() || !nextMinimum.trim()) return false
  return compareVersions(nextMinimum, currentMinimum) > 0
}

export function broadcastConfirmText(audience: AppUpdateAudience): string {
  return (
    `This sends the update notification to ${audience.activeCaptains} active captain(s). ` +
    `Push will reach ${audience.captainsWithTokens} captain(s) on ${audience.deviceTokens} device(s); ` +
    'everyone else still sees it in the in-app inbox.'
  )
}

export function cooldownText(seconds: number): string {
  if (seconds <= 0) return 'Ready to send'
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  if (minutes <= 0) return `Available in ${rest}s`
  return rest > 0 ? `Available in ${minutes}m ${rest}s` : `Available in ${minutes}m`
}
