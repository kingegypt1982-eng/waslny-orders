/**
 * Compares two mobile version strings (`1.0.2`, `v1.2`, `1.0.2+4`).
 *
 * Returns a negative number when `a` is older than `b`, zero when they are the
 * same release, and a positive number when `a` is newer. Build metadata and
 * pre-release suffixes are ignored so `1.0.2+4` compares as `1.0.2`.
 */
export function compareVersions(a: string, b: string): number {
  const left = versionParts(a);
  const right = versionParts(b);
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const l = left[index] ?? 0;
    const r = right[index] ?? 0;
    if (l !== r) return l < r ? -1 : 1;
  }
  return 0;
}

export function isValidVersion(value: string): boolean {
  return /^\d+(\.\d+){0,3}([+-][0-9A-Za-z.-]+)?$/.test(value.trim());
}

function versionParts(value: string): number[] {
  const release = value
    .trim()
    .replace(/^v/i, '')
    .split('+')[0]
    .split('-')[0];
  return release.split('.').map((part) => {
    const parsed = Number.parseInt(part, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  });
}
