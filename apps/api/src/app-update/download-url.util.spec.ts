import {
  downloadUrlError,
  isHostAllowed,
  parseAllowedHosts,
} from './download-url.util';

const allowed = '*.supabase.co,waslny-orders-production.up.railway.app';

describe('download URL validation', () => {
  it('accepts HTTPS links on a wildcard or exact allowlisted host', () => {
    expect(downloadUrlError('https://files.supabase.co/app.apk', allowed)).toBeNull();
    expect(
      downloadUrlError(
        'https://waslny-orders-production.up.railway.app/downloads/app.apk',
        allowed,
      ),
    ).toBeNull();
  });

  it('rejects HTTP, credentials, unknown hosts and empty values', () => {
    expect(downloadUrlError('http://files.supabase.co/app.apk', allowed)).toContain(
      'HTTPS',
    );
    expect(
      downloadUrlError('https://user:pass@files.supabase.co/app.apk', allowed),
    ).toContain('credentials');
    expect(downloadUrlError('https://evil.example.com/app.apk', allowed)).toContain(
      'not in APP_DOWNLOAD_ALLOWED_HOSTS',
    );
    expect(downloadUrlError('', allowed)).toContain('required');
  });

  it('requires a configured allowlist', () => {
    expect(downloadUrlError('https://files.supabase.co/app.apk', '')).toContain(
      'APP_DOWNLOAD_ALLOWED_HOSTS is not configured',
    );
  });

  it('wildcards match subdomains but not the bare apex domain', () => {
    const hosts = parseAllowedHosts('*.supabase.co');
    expect(isHostAllowed('files.supabase.co', hosts)).toBe(true);
    expect(isHostAllowed('supabase.co', hosts)).toBe(false);
    expect(isHostAllowed('files.evil.com', hosts)).toBe(false);
  });
});
