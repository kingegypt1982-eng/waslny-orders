import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CaptainStatus,
  NotificationType,
  UserRole,
} from '@prisma/client';
import { FirebaseService } from '../firebase/firebase.service';
import { PrismaService } from '../prisma/prisma.service';
import { downloadUrlError } from './download-url.util';
import { UpdateAppSettingsDto } from './dto/update-app-settings.dto';
import { compareVersions, isValidVersion } from './version.util';

const CHUNK_SIZE = 500;

export interface AppAudience {
  activeCaptains: number;
  captainsWithTokens: number;
  deviceTokens: number;
}

export interface AppVersionResponse {
  latestVersion: string;
  minimumVersion: string;
  downloadUrl: string | null;
  releaseNotes: string | null;
  updateAvailable: boolean;
  updateRequired: boolean;
  forceUpdateDisabled: boolean;
  platform: string | null;
  checkedAt: string;
}

@Injectable()
export class AppUpdateService {
  private readonly logger = new Logger(AppUpdateService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly firebase: FirebaseService,
    private readonly config: ConfigService,
  ) {}

  /** Public release metadata. The singleton row is created on first read. */
  getSettings() {
    return this.prisma.appSettings.upsert({
      where: { id: 'default' },
      create: {},
      update: {},
    });
  }

  /** Public, non-sensitive settings consumed by the mobile app. */
  async getPublicSettings() {
    const settings = await this.getSettings();
    return {
      emergencyNumber1: settings.emergencyNumber1,
      emergencyNumber2: settings.emergencyNumber2,
    };
  }

  async getVersion(
    currentVersion: string | undefined,
    platform: string | undefined,
  ): Promise<AppVersionResponse> {
    const settings = await this.getSettings();
    const forceUpdateDisabled = this.isForceUpdateDisabled();
    const downloadUrl = settings.downloadUrl?.trim() ?? '';
    const safeUrl = downloadUrlError(downloadUrl, this.allowedHosts()) === null;
    const current = (currentVersion ?? '').trim();
    const knownCurrent = current.length > 0 && isValidVersion(current);
    const updateAvailable =
      safeUrl &&
      knownCurrent &&
      compareVersions(current, settings.latestVersion) < 0;
    const updateRequired =
      !forceUpdateDisabled &&
      updateAvailable &&
      compareVersions(current, settings.minimumVersion) < 0;

    return {
      latestVersion: settings.latestVersion,
      minimumVersion: settings.minimumVersion,
      downloadUrl: settings.downloadUrl,
      releaseNotes: settings.releaseNotes,
      updateAvailable,
      updateRequired,
      forceUpdateDisabled,
      platform: platform ?? null,
      checkedAt: new Date().toISOString(),
    };
  }

  async updateSettings(input: UpdateAppSettingsDto) {
    const latestVersion = input.latestVersion.trim();
    const minimumVersion = input.minimumVersion.trim();
    if (compareVersions(minimumVersion, latestVersion) > 0) {
      throw new BadRequestException({
        code: 'MINIMUM_VERSION_ABOVE_LATEST',
        message: 'minimumVersion cannot be greater than latestVersion',
      });
    }

    const downloadUrl = (input.downloadUrl ?? '').trim() || null;
    if (downloadUrl) {
      const error = downloadUrlError(downloadUrl, this.allowedHosts());
      if (error) {
        throw new BadRequestException({
          code: 'INVALID_DOWNLOAD_URL',
          message: error,
        });
      }
    }

    const releaseNotes = (input.releaseNotes ?? '').trim() || null;
    return this.prisma.appSettings.upsert({
      where: { id: 'default' },
      create: {
        latestVersion,
        minimumVersion,
        downloadUrl,
        releaseNotes,
      },
      update: {
        latestVersion,
        minimumVersion,
        downloadUrl,
        releaseNotes,
      },
    });
  }

  async getAdminOverview() {
    const [settings, audience, broadcasts] = await Promise.all([
      this.getSettings(),
      this.audience(),
      this.prisma.appBroadcast.findMany({
        take: 20,
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    return {
      settings,
      audience,
      lastBroadcast: broadcasts[0] ?? null,
      broadcasts,
      cooldown: await this.cooldown(),
    };
  }

  async audience(): Promise<AppAudience> {
    const { captains, tokens } = await this.loadAudienceRows();
    return {
      activeCaptains: captains.length,
      captainsWithTokens: new Set(tokens.map((row) => row.userId)).size,
      deviceTokens: tokens.length,
    };
  }

  async cooldown() {
    const configured = Number.parseInt(
      this.config.get<string>('APP_UPDATE_COOLDOWN_MINUTES') ?? '10',
      10,
    );
    const cooldownMinutes =
      Number.isFinite(configured) && configured >= 0 ? configured : 10;
    if (cooldownMinutes === 0) {
      return { cooldownMinutes, secondsRemaining: 0 };
    }

    const last = await this.prisma.appBroadcast.findFirst({
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    if (!last) return { cooldownMinutes, secondsRemaining: 0 };

    const elapsedMs = Date.now() - new Date(last.createdAt).getTime();
    const remainingMs = cooldownMinutes * 60_000 - elapsedMs;
    return {
      cooldownMinutes,
      secondsRemaining: Math.max(0, Math.ceil(remainingMs / 1000)),
    };
  }

  async broadcast(adminId: string) {
    const settings = await this.getSettings();
    const downloadUrl = settings.downloadUrl?.trim() ?? '';
    const urlError = downloadUrlError(downloadUrl, this.allowedHosts());
    if (urlError) {
      throw new BadRequestException({
        code: 'INVALID_DOWNLOAD_URL',
        message: urlError,
      });
    }

    const cooldown = await this.cooldown();
    if (cooldown.secondsRemaining > 0) {
      throw new HttpException(
        {
          code: 'APP_UPDATE_COOLDOWN',
          message: 'An app update broadcast was sent recently.',
          retryAfterSeconds: cooldown.secondsRemaining,
        },
        429,
      );
    }

    const { captains, tokens } = await this.loadAudienceRows();
    const title = 'تحديث جديد للتطبيق';
    const body = `الإصدار ${settings.latestVersion} متاح الآن. اضغط لتحميل التحديث.`;
    const metadata = {
      screen: 'APP_UPDATE',
      version: settings.latestVersion,
      downloadUrl,
    };

    for (const chunk of chunkArray(
      captains.map((captain) => captain.userId),
      CHUNK_SIZE,
    )) {
      await this.prisma.notification.createMany({
        data: chunk.map((userId) => ({
          userId,
          title,
          body,
          type: NotificationType.APP_UPDATE,
          metadata,
        })),
      });
    }

    let successCount = 0;
    let failureCount = 0;
    const invalidTokens = new Set<string>();
    for (const chunk of chunkArray(
      tokens.map((row) => row.token),
      CHUNK_SIZE,
    )) {
      const result = await this.firebase.sendMulticast(
        chunk,
        title,
        body,
        {
          type: 'app_update',
          version: settings.latestVersion,
          downloadUrl,
        },
        { channelId: 'app_updates' },
      );
      successCount += result.successCount;
      failureCount += result.failureCount;
      for (const token of result.invalidTokens) invalidTokens.add(token);
    }

    if (invalidTokens.size > 0) {
      const invalid = [...invalidTokens];
      await this.prisma.deviceToken.deleteMany({
        where: { token: { in: invalid } },
      });
      // Keep the legacy single-token column consistent with DeviceToken.
      await this.prisma.captainProfile.updateMany({
        where: { fcmToken: { in: invalid } },
        data: { fcmToken: null },
      });
      this.logger.warn(
        `Removed ${invalid.length} invalid device token(s) after an app update broadcast`,
      );
    }

    const audience: AppAudience = {
      activeCaptains: captains.length,
      captainsWithTokens: new Set(tokens.map((row) => row.userId)).size,
      deviceTokens: tokens.length,
    };
    const broadcast = await this.prisma.appBroadcast.create({
      data: {
        sentByAdminId: adminId,
        version: settings.latestVersion,
        targetedCount: tokens.length,
        successCount,
        failureCount,
        inAppCount: captains.length,
      },
    });

    this.logger.log(
      `App update broadcast ${broadcast.id} version=${settings.latestVersion} ` +
        `captains=${captains.length} devices=${tokens.length} ` +
        `success=${successCount} failure=${failureCount}`,
    );
    return { broadcast, audience };
  }

  private async loadAudienceRows() {
    const [captains, tokens] = await Promise.all([
      this.prisma.captainProfile.findMany({
        where: {
          status: CaptainStatus.ACTIVE,
          user: { suspendedAt: null },
        },
        select: { userId: true },
      }),
      this.prisma.deviceToken.findMany({
        where: {
          user: {
            role: UserRole.CAPTAIN,
            suspendedAt: null,
            captain: { is: { status: CaptainStatus.ACTIVE } },
          },
        },
        select: { userId: true, token: true },
      }),
    ]);
    return { captains, tokens };
  }

  private isForceUpdateDisabled(): boolean {
    const value = (
      this.config.get<string>('APP_FORCE_UPDATE_DISABLED') ?? ''
    ).toLowerCase();
    return value === 'true' || value === '1';
  }

  private allowedHosts(): string {
    return this.config.get<string>('APP_DOWNLOAD_ALLOWED_HOSTS') ?? '';
  }
}

function chunkArray<T>(items: T[], size: number): T[][] {
  if (items.length === 0) return [];
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}
