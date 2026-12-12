import { BadRequestException } from '@nestjs/common';
import { AppUpdateService } from './app-update.service';

const baseSettings = {
  id: 'default',
  latestVersion: '1.0.3',
  minimumVersion: '1.0.1',
  downloadUrl: 'https://files.supabase.co/app.apk',
  releaseNotes: 'Bug fixes',
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

function setup(overrides: {
  settings?: Omit<typeof baseSettings, 'downloadUrl'> & { downloadUrl: string | null };
  captains?: { userId: string }[];
  tokens?: { userId: string; token: string }[];
  config?: Record<string, string>;
  lastBroadcast?: { createdAt: Date } | null;
} = {}) {
  const settings = overrides.settings ?? baseSettings;
  const captains = overrides.captains ?? [
    { userId: 'c1' },
    { userId: 'c2' },
  ];
  const tokens = overrides.tokens ?? [
    { userId: 'c1', token: 't1' },
    { userId: 'c2', token: 't2' },
  ];
  const configValues: Record<string, string> = {
    APP_DOWNLOAD_ALLOWED_HOSTS: '*.supabase.co',
    APP_UPDATE_COOLDOWN_MINUTES: '10',
    APP_FORCE_UPDATE_DISABLED: 'false',
    ...overrides.config,
  };

  const prisma = {
    appSettings: {
      upsert: jest.fn().mockResolvedValue(settings),
    },
    appBroadcast: {
      findFirst: jest.fn().mockResolvedValue(overrides.lastBroadcast ?? null),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({ id: 'broadcast-1' }),
    },
    captainProfile: {
      findMany: jest.fn().mockResolvedValue(captains),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    deviceToken: {
      findMany: jest.fn().mockResolvedValue(tokens),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    notification: {
      createMany: jest.fn().mockResolvedValue({ count: captains.length }),
    },
    appDownload: {
      create: jest.fn().mockResolvedValue({ id: 'download-1' }),
      count: jest.fn().mockResolvedValue(0),
      groupBy: jest.fn().mockResolvedValue([]),
    },
  };
  const firebase = {
    sendMulticast: jest.fn().mockResolvedValue({
      successCount: tokens.length,
      failureCount: 0,
      invalidTokens: [],
    }),
  };
  const config = {
    get: jest.fn((key: string) => configValues[key]),
  };

  const service = new AppUpdateService(
    prisma as never,
    firebase as never,
    config as never,
  );
  return { service, prisma, firebase, config };
}

describe('AppUpdateService', () => {
  describe('updateSettings', () => {
    it('rejects a minimumVersion above latestVersion', async () => {
      const { service, prisma } = setup();
      await expect(
        service.updateSettings({
          latestVersion: '1.0.2',
          minimumVersion: '1.0.3',
          downloadUrl: 'https://files.supabase.co/app.apk',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.appSettings.upsert).not.toHaveBeenCalled();
    });

    it('rejects an HTTP or non-allowlisted download URL', async () => {
      const { service } = setup();
      await expect(
        service.updateSettings({
          latestVersion: '1.0.3',
          minimumVersion: '1.0.1',
          downloadUrl: 'http://files.supabase.co/app.apk',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.updateSettings({
          latestVersion: '1.0.3',
          minimumVersion: '1.0.1',
          downloadUrl: 'https://evil.example.com/app.apk',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('saves a valid link and trims blank optional fields', async () => {
      const { service, prisma } = setup();
      await service.updateSettings({
        latestVersion: '1.0.3',
        minimumVersion: '1.0.1',
        downloadUrl: 'https://files.supabase.co/app.apk',
        releaseNotes: '  ',
      });
      expect(prisma.appSettings.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          update: expect.objectContaining({ releaseNotes: null }),
        }),
      );
    });
  });

  describe('getVersion', () => {
    it('marks an old app as required when it is below minimumVersion', async () => {
      const { service } = setup();
      await expect(service.getVersion('1.0.0', 'android')).resolves.toMatchObject({
        latestVersion: '1.0.3',
        minimumVersion: '1.0.1',
        updateAvailable: true,
        updateRequired: true,
        forceUpdateDisabled: false,
      });
    });

    it('does not force an update when the emergency switch is on', async () => {
      const { service } = setup({
        config: { APP_FORCE_UPDATE_DISABLED: 'true' },
      });
      await expect(service.getVersion('1.0.0', 'android')).resolves.toMatchObject({
        updateAvailable: true,
        updateRequired: false,
        forceUpdateDisabled: true,
      });
    });

    it('does not offer or force an update without a valid download URL', async () => {
      const { service } = setup({
        settings: { ...baseSettings, downloadUrl: 'http://files.supabase.co/app.apk' },
      });
      await expect(service.getVersion('1.0.0', 'android')).resolves.toMatchObject({
        updateAvailable: false,
        updateRequired: false,
      });
    });

    it('reports no update for the latest version', async () => {
      const { service } = setup();
      await expect(service.getVersion('1.0.3', 'android')).resolves.toMatchObject({
        updateAvailable: false,
        updateRequired: false,
      });
    });
  });

  describe('downloads', () => {
    const androidUa =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36';

    it('records only the source and device, then returns the APK URL', async () => {
      const { service, prisma } = setup();
      await expect(
        service.recordDownload({
          source: 'qr',
          userAgent: androidUa,
          ip: '203.0.113.9',
        }),
      ).resolves.toEqual({
        downloadUrl: 'https://files.supabase.co/app.apk',
        device: 'android',
      });

      expect(prisma.appDownload.create).toHaveBeenCalledWith({
        data: { source: 'qr', device: 'android' },
      });
      const stored = JSON.stringify(prisma.appDownload.create.mock.calls[0]);
      expect(stored).not.toContain('203.0.113.9');
      expect(stored).not.toContain('Pixel');
    });

    it('maps an unknown source to other and an iPhone to ios', async () => {
      const { service, prisma } = setup();
      const result = await service.recordDownload({
        source: 'spam',
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X)',
      });

      expect(result.device).toBe('ios');
      expect(prisma.appDownload.create).toHaveBeenCalledWith({
        data: { source: 'other', device: 'ios' },
      });
    });

    it('still returns the APK link when the database write fails', async () => {
      const { service, prisma } = setup();
      prisma.appDownload.create.mockRejectedValue(new Error('db down'));

      await expect(
        service.recordDownload({ source: 'website', userAgent: androidUa }),
      ).resolves.toMatchObject({
        downloadUrl: 'https://files.supabase.co/app.apk',
      });
    });

    it('does not redirect when the configured URL is not allowed', async () => {
      const { service, prisma } = setup({
        settings: {
          ...baseSettings,
          downloadUrl: 'https://evil.example.com/app.apk',
        },
      });

      await expect(
        service.recordDownload({ source: 'website', userAgent: androidUa }),
      ).resolves.toMatchObject({ downloadUrl: null });
      // The click is still counted even when the link is unusable.
      expect(prisma.appDownload.create).toHaveBeenCalledTimes(1);
    });

    it('throttles repeated clicks from the same IP but keeps redirecting', async () => {
      const { service, prisma } = setup({
        config: { APP_DOWNLOAD_RATE_LIMIT_PER_MINUTE: '1' },
      });

      const first = await service.recordDownload({
        source: 'website',
        userAgent: androidUa,
        ip: '198.51.100.4',
      });
      const second = await service.recordDownload({
        source: 'website',
        userAgent: androidUa,
        ip: '198.51.100.4',
      });

      expect(first.downloadUrl).toBe('https://files.supabase.co/app.apk');
      expect(second.downloadUrl).toBe('https://files.supabase.co/app.apk');
      expect(prisma.appDownload.create).toHaveBeenCalledTimes(1);
    });

    it('aggregates totals with a source and device split', async () => {
      const { service, prisma } = setup();
      prisma.appDownload.count
        .mockResolvedValueOnce(40)
        .mockResolvedValueOnce(6)
        .mockResolvedValueOnce(22);
      prisma.appDownload.groupBy
        .mockResolvedValueOnce([
          { source: 'website', _count: { _all: 25 } },
          { source: 'qr', _count: { _all: 10 } },
          { source: 'update', _count: { _all: 5 } },
          { source: 'legacy', _count: { _all: 99 } },
        ])
        .mockResolvedValueOnce([
          { device: 'android', _count: { _all: 30 } },
          { device: 'ios', _count: { _all: 7 } },
          { device: 'other', _count: { _all: 3 } },
        ]);

      await expect(service.getDownloadStats()).resolves.toEqual({
        total: 40,
        today: 6,
        last7Days: 22,
        bySource: { website: 25, qr: 10, update: 5, other: 0 },
        byDevice: { android: 30, ios: 7, desktop: 0, other: 3 },
      });
    });
  });

  describe('audience and cooldown', () => {
    it('counts active captains and unique captains with devices', async () => {
      const { service } = setup({
        captains: [{ userId: 'c1' }, { userId: 'c2' }, { userId: 'c3' }],
        tokens: [
          { userId: 'c1', token: 't1' },
          { userId: 'c1', token: 't2' },
          { userId: 'c2', token: 't3' },
        ],
      });
      await expect(service.audience()).resolves.toEqual({
        activeCaptains: 3,
        captainsWithTokens: 2,
        deviceTokens: 3,
      });
    });

    it('reports the remaining cooldown from the last broadcast', async () => {
      const { service } = setup({
        lastBroadcast: { createdAt: new Date(Date.now() - 60_000) },
      });
      const cooldown = await service.cooldown();
      expect(cooldown.cooldownMinutes).toBe(10);
      expect(cooldown.secondsRemaining).toBeGreaterThan(500);
      expect(cooldown.secondsRemaining).toBeLessThanOrEqual(540);
    });
  });

  describe('broadcast', () => {
    it('refuses a second broadcast during the cooldown window', async () => {
      const { service, firebase } = setup({
        lastBroadcast: { createdAt: new Date() },
      });
      await expect(service.broadcast('admin-1')).rejects.toMatchObject({
        status: 429,
      });
      expect(firebase.sendMulticast).not.toHaveBeenCalled();
    });

    it('refuses to broadcast without a valid download URL', async () => {
      const { service } = setup({
        settings: { ...baseSettings, downloadUrl: null },
      });
      await expect(service.broadcast('admin-1')).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('creates in-app notifications and chunks FCM into batches of at most 500', async () => {
      const tokens = Array.from({ length: 1201 }, (_, index) => ({
        userId: `c${index}`,
        token: `token-${index}`,
      }));
      const { service, prisma, firebase } = setup({
        captains: [{ userId: 'c1' }, { userId: 'c2' }],
        tokens,
      });
      firebase.sendMulticast.mockImplementation(async (chunk: string[]) => ({
        successCount: chunk.length - 1,
        failureCount: 1,
        invalidTokens: [chunk[0]],
      }));

      const result = await service.broadcast('admin-1');

      expect(prisma.notification.createMany).toHaveBeenCalledWith({
        data: expect.arrayContaining([
          expect.objectContaining({ type: 'APP_UPDATE' }),
        ]),
      });
      const chunkSizes = firebase.sendMulticast.mock.calls.map(
        (call) => (call[0] as string[]).length,
      );
      expect(chunkSizes).toEqual([500, 500, 201]);
      expect(prisma.deviceToken.deleteMany).toHaveBeenCalledWith({
        where: { token: { in: expect.arrayContaining(['token-0']) } },
      });
      expect(prisma.appBroadcast.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          sentByAdminId: 'admin-1',
          version: '1.0.3',
          targetedCount: 1201,
          successCount: 1198,
          failureCount: 3,
          inAppCount: 2,
        }),
      });
      expect(result.audience.deviceTokens).toBe(1201);
    });
  });
});
