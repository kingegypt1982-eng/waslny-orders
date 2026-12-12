import {
  detectDownloadDevice,
  DownloadRateLimiter,
  normalizeDownloadSource,
} from './app-download.util';

describe('app download helpers', () => {
  describe('normalizeDownloadSource', () => {
    it('keeps the allow-listed sources', () => {
      expect(normalizeDownloadSource('website')).toBe('website');
      expect(normalizeDownloadSource(' QR ')).toBe('qr');
      expect(normalizeDownloadSource('update')).toBe('update');
    });

    it('maps anything else (including the legacy `site`) safely', () => {
      expect(normalizeDownloadSource('site')).toBe('website');
      expect(normalizeDownloadSource('spam')).toBe('other');
      expect(normalizeDownloadSource(null)).toBe('other');
      expect(normalizeDownloadSource(undefined)).toBe('other');
    });
  });

  describe('detectDownloadDevice', () => {
    it('classifies Android and iOS User-Agents', () => {
      expect(
        detectDownloadDevice(
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36',
        ),
      ).toBe('android');
      expect(
        detectDownloadDevice(
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Version/17.5 Mobile Safari/604.1',
        ),
      ).toBe('ios');
      expect(
        detectDownloadDevice(
          'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) Mobile Safari/604.1',
        ),
      ).toBe('ios');
    });

    it('classifies desktop browsers and unknown agents', () => {
      expect(
        detectDownloadDevice(
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0 Safari/537.36',
        ),
      ).toBe('desktop');
      expect(detectDownloadDevice('curl/8.4.0')).toBe('other');
      expect(detectDownloadDevice('')).toBe('other');
      expect(detectDownloadDevice(undefined)).toBe('other');
    });
  });

  describe('DownloadRateLimiter', () => {
    it('allows up to the per-window limit and then blocks', () => {
      let now = 1_000;
      const limiter = new DownloadRateLimiter(2, 60_000, () => now);

      expect(limiter.allow('key')).toBe(true);
      expect(limiter.allow('key')).toBe(true);
      expect(limiter.allow('key')).toBe(false);

      now += 60_001;
      expect(limiter.allow('key')).toBe(true);
    });

    it('tracks keys independently', () => {
      const limiter = new DownloadRateLimiter(1, 60_000, () => 5);
      expect(limiter.allow('a')).toBe(true);
      expect(limiter.allow('b')).toBe(true);
      expect(limiter.allow('a')).toBe(false);
    });
  });
});
