import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SiteSettingsService } from './site-settings.service';

const row = (overrides: Record<string, unknown> = {}) => ({
  id: 'default',
  facebookUrl: null,
  instagramUrl: null,
  tiktokUrl: null,
  whatsappNumber: null,
  supportEmail: null,
  updatedAt: new Date('2026-12-06T00:00:00Z'),
  ...overrides,
});

function build(prisma: Record<string, unknown> = {}) {
  const client = {
    siteSettings: {
      findUnique: jest.fn().mockResolvedValue(row()),
      upsert: jest.fn().mockImplementation(({ create, update }) => row(update ?? create)),
      ...((prisma as any).siteSettings ?? {}),
    },
  };
  return { service: new SiteSettingsService(client as unknown as PrismaService), client };
}

describe('SiteSettingsService', () => {
  it('returns only configured public fields', async () => {
    const { service } = build({
      siteSettings: {
        findUnique: jest.fn().mockResolvedValue(row({
          facebookUrl: ' https://facebook.com/wasalny ',
          instagramUrl: '',
          whatsappNumber: '+201012345678',
          supportEmail: 'hello@wasalny.app',
        })),
      },
    });

    await expect(service.getPublicSettings()).resolves.toEqual({
      facebookUrl: 'https://facebook.com/wasalny',
      whatsappNumber: '+201012345678',
      supportEmail: 'hello@wasalny.app',
    });
  });

  it('returns an empty object when the singleton row does not exist', async () => {
    const { service } = build({
      siteSettings: { findUnique: jest.fn().mockResolvedValue(null) },
    });
    await expect(service.getPublicSettings()).resolves.toEqual({});
  });

  it('normalizes a valid settings payload before upserting', async () => {
    const upsert = jest.fn().mockImplementation(({ create }) => row(create));
    const { service } = build({ siteSettings: { upsert } });

    await service.saveSettings({
      facebookUrl: 'https://www.facebook.com/wasalny',
      instagramUrl: 'https://instagram.com/wasalny',
      tiktokUrl: null,
      whatsappNumber: '+20 101 234 5678',
      supportEmail: 'hello@wasalny.app',
    });

    expect(upsert).toHaveBeenCalledWith({
      where: { id: 'default' },
      create: {
        facebookUrl: 'https://www.facebook.com/wasalny',
        instagramUrl: 'https://instagram.com/wasalny',
        tiktokUrl: null,
        whatsappNumber: '201012345678',
        supportEmail: 'hello@wasalny.app',
      },
      update: expect.objectContaining({ whatsappNumber: '201012345678' }),
    });
  });

  it.each([
    ['http://facebook.com/wasalny', 'https'],
    ['https://evil.example/facebook', 'النطاق'],
    ['https://instagram.com.evil.example/x', 'النطاق'],
  ])('rejects invalid social URL %s', async (facebookUrl, fragment) => {
    const { service, client } = build();
    await expect(service.saveSettings({ facebookUrl })).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.saveSettings({ facebookUrl })).rejects.toThrow(fragment);
    expect(client.siteSettings.upsert).not.toHaveBeenCalled();
  });

  it.each(['abc', '123', '1234567890123456'])(
    'rejects non-numeric/invalid WhatsApp number %s',
    async (whatsappNumber) => {
      const { service } = build();
      await expect(service.saveSettings({ whatsappNumber })).rejects.toThrow(
        BadRequestException,
      );
    },
  );

  it('allows clearing every optional field', async () => {
    const upsert = jest.fn().mockResolvedValue(row());
    const { service } = build({ siteSettings: { upsert } });
    await service.saveSettings({
      facebookUrl: null,
      instagramUrl: null,
      tiktokUrl: null,
      whatsappNumber: null,
      supportEmail: null,
    });
    expect(upsert).toHaveBeenCalledWith({
      where: { id: 'default' },
      create: {
        facebookUrl: null,
        instagramUrl: null,
        tiktokUrl: null,
        whatsappNumber: null,
        supportEmail: null,
      },
      update: expect.objectContaining({ facebookUrl: null }),
    });
  });
});
