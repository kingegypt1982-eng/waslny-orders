/**
 * Validates the public app download URL before an admin can save it.
 *
 * Only HTTPS links on an explicitly configured host are accepted. Wildcards
 * such as `*.supabase.co` match subdomains but not the bare apex domain.
 * Returning a human-readable reason keeps the admin form useful without
 * leaking whether an unrelated host exists.
 */
export function downloadUrlError(
  url: string | null | undefined,
  allowedHosts: string | null | undefined,
): string | null {
  const value = (url ?? '').trim();
  if (!value) return 'A download URL is required.';

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return 'The download URL is not a valid URL.';
  }

  if (parsed.protocol !== 'https:') {
    return 'The download URL must use HTTPS.';
  }
  if (!parsed.hostname) {
    return 'The download URL must include a hostname.';
  }
  if (parsed.username || parsed.password) {
    return 'The download URL must not contain credentials.';
  }

  const allowed = parseAllowedHosts(allowedHosts);
  if (allowed.length === 0) {
    return 'APP_DOWNLOAD_ALLOWED_HOSTS is not configured on the server.';
  }
  if (!isHostAllowed(parsed.hostname, allowed)) {
    return `The host ${parsed.hostname} is not in APP_DOWNLOAD_ALLOWED_HOSTS.`;
  }
  return null;
}

export function parseAllowedHosts(value: string | null | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
}

export function isHostAllowed(hostname: string, allowedHosts: string[]): boolean {
  const host = hostname.toLowerCase();
  return allowedHosts.some((entry) => {
    if (entry.startsWith('*.')) {
      const suffix = entry.slice(1); // ".supabase.co"
      return host.endsWith(suffix) && host !== suffix.slice(1);
    }
    return host === entry;
  });
}
