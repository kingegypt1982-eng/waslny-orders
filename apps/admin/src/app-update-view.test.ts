import { describe, expect, it } from 'vitest'
import {
  broadcastConfirmText,
  cooldownText,
  compareVersions,
  formFromSettings,
  isHttpsUrl,
  needsMinimumConfirmation,
} from './app-update-view'

describe('app update view helpers', () => {
  it('compares numeric version segments', () => {
    expect(compareVersions('1.0.2', '1.0.10')).toBeLessThan(0)
    expect(compareVersions('1.10.0', '1.9.9')).toBeGreaterThan(0)
    expect(compareVersions('1.0.2+4', '1.0.2')).toBe(0)
  })

  it('only accepts HTTPS download links', () => {
    expect(isHttpsUrl('https://files.supabase.co/app.apk')).toBe(true)
    expect(isHttpsUrl('http://files.supabase.co/app.apk')).toBe(false)
    expect(isHttpsUrl('https://user:pass@files.supabase.co/app.apk')).toBe(false)
    expect(isHttpsUrl('not a url')).toBe(false)
  })

  it('asks for confirmation only when the minimum version is raised', () => {
    expect(needsMinimumConfirmation('1.0.0', '1.0.1')).toBe(true)
    expect(needsMinimumConfirmation('1.0.1', '1.0.1')).toBe(false)
    expect(needsMinimumConfirmation('1.0.2', '1.0.1')).toBe(false)
  })

  it('describes the broadcast audience and cooldown', () => {
    const text = broadcastConfirmText({
      activeCaptains: 12,
      captainsWithTokens: 9,
      deviceTokens: 11,
    })
    expect(text).toContain('12 active captain')
    expect(text).toContain('9 captain')
    expect(text).toContain('11 device')
    expect(cooldownText(0)).toBe('Ready to send')
    expect(cooldownText(65)).toContain('1m 5s')
  })

  it('hydrates the form from settings', () => {
    expect(
      formFromSettings({
        latestVersion: '1.0.3',
        minimumVersion: '1.0.1',
        downloadUrl: null,
        releaseNotes: null,
      }),
    ).toEqual({
      latestVersion: '1.0.3',
      minimumVersion: '1.0.1',
      downloadUrl: '',
      releaseNotes: '',
    })
  })
})
