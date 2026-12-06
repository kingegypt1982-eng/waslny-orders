import { BadRequestException, Injectable } from '@nestjs/common';
import { SiteSettings } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateSiteSettingsDto } from './dto/update-site-settings.dto';
import { normalizeWhatsappNumber } from './phone.util';

const URL_HOSTS: Record<'facebookUrl' | 'instagramUrl' | 'tiktokUrl', string[]> = {
  facebookUrl: ['facebook.com', 'fb.com'],
  instagramUrl: ['instagram.com'],
  tiktokUrl: ['tiktok.com'],
};

const PUBLIC_FIELDS = [
  'facebookUrl',
  'instagramUrl',
  'tiktokUrl',
  'whatsappNumber',
  'supportEmail',
] as const;

function invalid(message: string): never {
  throw new BadRequestException({ code: 'INVALID_SITE_SETTINGS', message });
}

function normalizeUrl(
  value: string | null | undefined,
  field: keyof typeof URL_HOSTS,
): string | null {
  if (value == null) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return invalid('أحد الروابط غير صالح. تأكد من كتابة الرابط كاملًا.');
  }
  if (url.protocol !== 'https:') {
    return invalid('يجب أن تبدأ روابط التواصل الاجتماعي بـ https://.');
  }
  if (url.username || url.password) {
    return invalid('الروابط التي تحتوي على بيانات دخول غير مسموح بها.');
  }
  const host = url.hostname.toLowerCase();
  const allowed = URL_HOSTS[field];
  if (!allowed.some((domain) => host === domain || host.endsWith(`.${domain}`))) {
    return invalid('الرابط لا يخص النطاق المتوقع لهذا الحقل.');
  }
  return value;
}

function normalizeWhatsapp(value: string | null | undefined): string | null {
  if (value == null) return null;
  const digits = normalizeWhatsappNumber(value);
  if (digits.length < 8 || digits.length > 15) {
    return invalid('رقم واتساب يجب أن يحتوي على أرقام فقط (8 إلى 15 رقمًا).');
  }
  return digits;
}

@Injectable()
export class SiteSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Public payload: configured fields only, never the internal id/updatedAt. */
  async getPublicSettings(): Promise<Partial<Record<(typeof PUBLIC_FIELDS)[number], string>>> {
    const settings = await this.prisma.siteSettings.findUnique({
      where: { id: 'default' },
    });
    if (!settings) return {};
    const result: Partial<Record<(typeof PUBLIC_FIELDS)[number], string>> = {};
    for (const field of PUBLIC_FIELDS) {
      const value = settings[field]?.trim();
      if (value) result[field] = value;
    }
    return result;
  }

  getAdminSettings(): Promise<SiteSettings> {
    return this.prisma.siteSettings.upsert({
      where: { id: 'default' },
      create: {},
      update: {},
    });
  }

  async saveSettings(input: UpdateSiteSettingsDto): Promise<SiteSettings> {
    const data = {
      facebookUrl: normalizeUrl(input.facebookUrl, 'facebookUrl'),
      instagramUrl: normalizeUrl(input.instagramUrl, 'instagramUrl'),
      tiktokUrl: normalizeUrl(input.tiktokUrl, 'tiktokUrl'),
      whatsappNumber: normalizeWhatsapp(input.whatsappNumber),
      supportEmail: input.supportEmail?.trim() || null,
    };
    return this.prisma.siteSettings.upsert({
      where: { id: 'default' },
      create: data,
      update: data,
    });
  }
}
