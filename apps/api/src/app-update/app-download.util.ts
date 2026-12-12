/**
 * Pure helpers for the public app-download counter.
 *
 * Nothing here keeps personal data: the User-Agent is only classified into a
 * coarse device label and an IP address is only used (after an in-memory keyed
 * hash) to throttle fake clicks. Neither value is written to the database.
 */

export const DOWNLOAD_SOURCES = ['website', 'qr', 'update', 'other'] as const;
export type DownloadSource = (typeof DOWNLOAD_SOURCES)[number];

export const DOWNLOAD_DEVICES = ['android', 'ios', 'desktop', 'other'] as const;
export type DownloadDevice = (typeof DOWNLOAD_DEVICES)[number];

/** Maps any caller-supplied `source` onto the fixed allow-list. */
export function normalizeDownloadSource(
  value: string | null | undefined,
): DownloadSource {
  const source = (value ?? '').trim().toLowerCase();
  if (source === 'website' || source === 'qr' || source === 'update') {
    return source;
  }
  // Legacy website links used `site` before the tracking endpoint existed.
  if (source === 'site') return 'website';
  return 'other';
}

/** Classifies a User-Agent without storing or logging it. */
export function detectDownloadDevice(
  userAgent: string | null | undefined,
): DownloadDevice {
  const ua = (userAgent ?? '').toLowerCase();
  if (!ua) return 'other';
  if (ua.includes('android')) return 'android';
  if (
    ua.includes('iphone') ||
    ua.includes('ipad') ||
    ua.includes('ipod') ||
    ua.includes('ios')
  ) {
    return 'ios';
  }
  if (
    ua.includes('windows nt') ||
    ua.includes('macintosh') ||
    ua.includes('linux') ||
    ua.includes('cros')
  ) {
    return 'desktop';
  }
  return 'other';
}

/**
 * Very small per-window limiter. Callers pass a non-reversible key (a keyed
 * hash of the IP), so the raw address never lives in memory here either.
 */
export class DownloadRateLimiter {
  private readonly windows = new Map<string, number[]>();
  private readonly maxKeys = 5_000;

  constructor(
    private readonly limit: number,
    private readonly windowMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** Returns true while the key is under its per-window limit. */
  allow(key: string): boolean {
    const current = this.now();
    const cutoff = current - this.windowMs;
    let stamps = this.windows.get(key);
    if (!stamps) {
      if (this.windows.size >= this.maxKeys) this.windows.clear();
      stamps = [];
      this.windows.set(key, stamps);
    }
    const recent = stamps.filter((stamp) => stamp > cutoff);
    if (recent.length >= this.limit) {
      this.windows.set(key, recent);
      return false;
    }
    recent.push(current);
    this.windows.set(key, recent);
    return true;
  }
}
