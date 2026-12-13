import { Body, Controller, Get, Logger, Optional, Param, Patch, Post, Res, StreamableFile, UseGuards } from '@nestjs/common';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsBoolean, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';
import { randomUUID } from 'crypto';
import type { Response } from 'express';
import { basename } from 'path';
import { memoryStorage } from 'multer';
import { CaptainAdvanceStatus, CaptainStatus, OrderStatus, Prisma } from '@prisma/client';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.module';
import { NationalIdCryptoService } from './national-id-crypto.service';
import { validateEgyptianNationalId } from './national-id.util';
import { CaptainProfileUpdateDto } from './captain-profile.dto';
import { netEarnings, periodStarts, tierProgress } from './captain-achievements';
import { normalizeVehicleMake, normalizeVehicleModel } from './vehicle-catalog';
import { DEFAULT_MAX_RADIUS_KM, DEFAULT_MIN_RADIUS_KM } from '../orders/orders.constants';
import { FcmService } from '../firebase/fcm.service';
import { ReferralService } from '../referrals/referral.service';
import { StorageService } from '../storage/storage.service';
import { detectDocumentContent } from '../storage/document-content';
import {
  belongsToCaptain,
  captainDocumentPrefix,
  documentField,
  isDocumentType,
  isSafeStorageKey,
  storedDocumentKey,
} from '../storage/document-types';
import { requiredDocumentTypes, resolveDocumentStates } from '../storage/captain-documents';
import {
  documentReviewsForCaptain,
  markDocumentSubmitted,
} from '../storage/document-review';
import {
  INVALID_DOCUMENT_MESSAGE,
  MISSING_DOCUMENT_MESSAGE,
} from '../storage/object-storage';
import {
  ClearDeviceTokenDto,
  DeviceTokenDto,
} from '../firebase/device-token.dto';

class LocationDto {
  @IsNumber() @Min(-90) @Max(90) latitude: number;
  @IsNumber() @Min(-180) @Max(180) longitude: number;
}

class AvailabilityDto {
  @IsBoolean() isOnline: boolean;
  @IsOptional() @IsNumber() @Min(1) @Max(100) serviceRadiusKm?: number;
}

@ApiTags('Captains')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('CAPTAIN')
@Controller('captains')
export class CaptainsController {
  private readonly logger = new Logger(CaptainsController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly crypto: NationalIdCryptoService,
    private readonly fcm: FcmService,
    private readonly storage: StorageService,
    @Optional() private readonly referrals?: ReferralService,
  ) {}

  @Get('me') async profile(@CurrentUser() user: { id: string }) {
    const profile = await this.prisma.captainProfile.findUnique({
      where: { userId: user.id },
      include: { user: { select: { id: true, name: true, email: true, phone: true, wallet: true } } },
    });
    if (!profile) return profile;
    const missing: string[] = [];
    if (!profile.user?.phone?.trim()) missing.push('phone');
    if (!profile.nationalIdHash || !profile.nationalIdLast4) missing.push('nationalId');
    if (!profile.governorate) missing.push('governorate');
    if (!profile.licenseNumber) missing.push('licenseNumber');
    if (!profile.vehicleRegistrationNumber) missing.push('vehicleRegistrationNumber');
    if (!profile.dateOfBirth) missing.push('dateOfBirth');
    if (!profile.vehicleType || !profile.vehiclePlate) missing.push('vehicle');
    if (!profile.vehicleMake || !profile.vehicleColor) missing.push('vehicleDetails');
    if (!profile.profilePhotoDocument || profile.profilePhotoDocument === 'PENDING_UPLOAD') missing.push('profilePhoto');
    // The new document is only mandatory for applications that can still be
    // approved; existing ACTIVE/SUSPENDED captains are not blocked by it.
    if (
      (profile.status === CaptainStatus.PENDING || profile.status === CaptainStatus.REJECTED) &&
      (!profile.vehiclePhotoDocument || profile.vehiclePhotoDocument === 'PENDING_UPLOAD')
    ) {
      missing.push('vehiclePhoto');
    }
    // GET routes must not create the settings row as a side effect. Fall back
    // to the schema defaults when the singleton row has never been created.
    const settings = await this.prisma.pricingSettings.findUnique({ where: { id: 'default' } });
    const safe = { ...profile } as Record<string, unknown>;
    delete safe.nationalIdEncrypted;
    delete safe.nationalIdHash;
    // The raw JSON includes the requesting admin id; captains only receive the
    // projected `documentReviews` below.
    delete safe.documentReview;
    // A single bucket listing backs every document type; failures fall back to
    // the database view so the profile endpoint keeps working during an outage.
    const documentStates = await resolveDocumentStates(this.storage, user.id, profile);
    const referral = this.referrals
      ? await this.referrals.captainSummary(user.id)
      : undefined;
    return {
      ...safe,
      missing,
      documentStates,
      documentReviews: documentReviewsForCaptain((profile as any).documentReview),
      ...(referral ? { referral } : {}),
      radiusBand: {
        min: Number(settings?.minRadiusKm ?? DEFAULT_MIN_RADIUS_KM),
        max: Number(settings?.maxRadiusKm ?? DEFAULT_MAX_RADIUS_KM),
      },
    };
  }

  /**
   * Captain-only achievements summary: rating, lifetime trips, tier progress,
   * and day/week/month completed-trip counts with net earnings.
   */
  @Get('me/achievements')
  async achievements(@CurrentUser() user: { id: string }) {
    const profile = await this.prisma.captainProfile.findUnique({
      where: { userId: user.id },
      select: { rating: true, totalTrips: true },
    });
    if (!profile) throw new NotFoundException('Captain profile not found');

    const starts = periodStarts(new Date());
    const aggregate = (from: Date) =>
      this.prisma.order.aggregate({
        where: { captainId: user.id, status: OrderStatus.COMPLETED, completedAt: { gte: from } },
        _count: { id: true },
        _sum: { price: true, commission: true },
      });

    const [day, week, month] = await Promise.all([
      aggregate(starts.day),
      aggregate(starts.week),
      aggregate(starts.month),
    ]);

    const period = (row: typeof day, from: Date) => ({
      from: from.toISOString(),
      earnings: netEarnings(row._sum.price, row._sum.commission),
      completedTrips: row._count.id,
    });
    const tier = tierProgress(profile.totalTrips);

    return {
      rating: Math.round(Number(profile.rating) * 100) / 100,
      totalTrips: profile.totalTrips,
      currency: 'EGP',
      tier: tier.tier,
      nextTier: tier.nextTier,
      tripsToNextTier: tier.tripsToNextTier,
      progressPercent: tier.progressPercent,
      periods: {
        day: period(day, starts.day),
        week: period(week, starts.week),
        month: period(month, starts.month),
      },
    };
  }

  @Post('documents/:type')
  @UseInterceptors(FileInterceptor('file', {
    storage: memoryStorage(),
    limits: { fileSize: 8 * 1024 * 1024 },
  }))
  async uploadDocument(
    @CurrentUser() user: { id: string },
    @Param('type') type: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    const field = documentField(type);
    if (!field || !file) throw new BadRequestException('Document type and file are required');

    // The declared MIME type and filename are client-controlled; only the bytes
    // decide what the document is and which extension/content type it gets.
    const detected = detectDocumentContent(file.buffer);
    if (!detected) throw new BadRequestException(INVALID_DOCUMENT_MESSAGE);

    const key = `${captainDocumentPrefix(user.id)}${type}/${randomUUID()}${detected.extension}`;
    if (!isSafeStorageKey(key)) throw new BadRequestException('Document key is invalid');

    const existing = await this.prisma.captainProfile.findUnique({
      where: { userId: user.id },
      select: { [field]: true, status: true, documentReview: true },
    });
    const oldKey = storedDocumentKey((existing as Record<string, unknown> | null)?.[field]);
    const submittedReview = isDocumentType(type)
      ? markDocumentSubmitted(
          (existing as Record<string, unknown> | null)?.documentReview,
          type,
        )
      : null;

    await this.storage.put(key, file.buffer, detected.contentType);
    try {
      await this.prisma.captainProfile.update({
        where: { userId: user.id },
        data: {
          [field]: key,
          ...(submittedReview
            ? { documentReview: submittedReview as Prisma.InputJsonValue }
            : {}),
        },
      });
    } catch (error) {
      // Compensation: the database never learned about the new object.
      try {
        await this.storage.delete(key);
      } catch {
        // Best effort; the original database error is the one to report.
      }
      throw error;
    }

    if ((existing as Record<string, unknown> | null)?.status === CaptainStatus.REJECTED) {
      await this.promoteRejectedApplicationWhenComplete(user.id);
    }

    if (oldKey && oldKey !== key && belongsToCaptain(oldKey, user.id)) {
      try {
        await this.storage.delete(oldKey);
      } catch {
        // The new document is already live; a failed cleanup must not fail the
        // request. The warning intentionally omits the key/path.
        this.logger.warn('Could not delete a replaced captain document');
      }
    }

    return { type, uploaded: true };
  }

  /**
   * A rejected application returns to the review queue only after every
   * required document is present in storage. ACTIVE captains are never
   * touched by a re-upload.
   */
  private async promoteRejectedApplicationWhenComplete(userId: string) {
    const profile = await this.prisma.captainProfile.findUnique({ where: { userId } });
    if (!profile || (profile as Record<string, unknown>).status !== CaptainStatus.REJECTED) {
      return;
    }
    const states = await resolveDocumentStates(this.storage, userId, profile);
    const required = requiredDocumentTypes(CaptainStatus.REJECTED);
    if (!required.every((type) => states[type] === 'uploaded')) return;
    await this.prisma.captainProfile.update({
      where: { userId },
      data: { status: CaptainStatus.PENDING },
    });
  }

  @Get('me/documents/:type')
  async myDocument(
    @CurrentUser() user: { id: string },
    @Param('type') type: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const field = documentField(type);
    if (!field) throw new BadRequestException('Unknown document type');
    const profile = await this.prisma.captainProfile.findUnique({
      where: { userId: user.id },
      select: { [field]: true },
    });
    const key = storedDocumentKey((profile as Record<string, unknown> | null)?.[field]);
    if (!key) throw new BadRequestException('Document has not been uploaded');
    // Ownership is anchored to the authenticated captain, never to a path sent
    // by the client; legacy keys stored under another captain are rejected.
    if (!belongsToCaptain(key, user.id)) throw new BadRequestException('Document not found');

    const object = await this.storage.get(key);
    if (!object) throw new NotFoundException(MISSING_DOCUMENT_MESSAGE);

    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(object.stream, {
      type: object.contentType,
      disposition: `inline; filename="${basename(key)}"`,
      ...(object.size ? { length: object.size } : {}),
    });
  }

  @Patch('me/profile')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async updateProfile(@CurrentUser() user: { id: string }, @Body() body: CaptainProfileUpdateDto) {
    const data: any = {};

    if (body.phone !== undefined) {
      data.user = { update: { phone: body.phone } };
    }

    if (body.governorate !== undefined) {
      data.governorate = body.governorate;
    }
    if (body.licenseNumber !== undefined) {
      data.licenseNumber = body.licenseNumber.trim() || null;
    }
    if (body.vehicleRegistrationNumber !== undefined) {
      data.vehicleRegistrationNumber = body.vehicleRegistrationNumber.trim() || null;
    }
    if (body.vehiclePlate !== undefined) {
      data.vehiclePlate = body.vehiclePlate.trim() || null;
    }
    if (body.vehicleMake !== undefined) {
      data.vehicleMake = normalizeVehicleMake(body.vehicleMake);
    }
    if (body.vehicleModel !== undefined) {
      data.vehicleModel = body.vehicleModel
        ? normalizeVehicleModel(
            (body.vehicleMake ? normalizeVehicleMake(body.vehicleMake) : null) ?? data.vehicleMake ?? '',
            body.vehicleModel,
          )
        : null;
    }
    if (body.vehicleColor !== undefined) {
      data.vehicleColor = body.vehicleColor.trim() || null;
    }

    if (body.dateOfBirth !== undefined) {
      const parsed = new Date(body.dateOfBirth);
      if (Number.isNaN(parsed.getTime())) throw new BadRequestException('dateOfBirth must be a valid date');
      data.dateOfBirth = parsed;
    }

    if (body.nationalId !== undefined) {
      const nid = body.nationalId.trim();
      const validation = validateEgyptianNationalId(nid);
      if (!validation.valid) {
        throw new BadRequestException(validation.error || 'Invalid national ID');
      }
      const hash = this.crypto.hash(nid);
      const exists = await this.prisma.captainProfile.findFirst({
        where: {
          nationalIdHash: hash,
          userId: { not: user.id },
        },
        select: { userId: true },
      });
      if (exists) {
        throw new ConflictException({ code: 'NATIONAL_ID_DUPLICATE', message: 'National ID is already registered' });
      }
      data.nationalIdEncrypted = this.crypto.encrypt(nid);
      data.nationalIdHash = hash;
      data.nationalIdLast4 = this.crypto.last4(nid);
      if (body.dateOfBirth === undefined) {
        data.dateOfBirth = new Date(Date.UTC(validation.birthYear!, validation.birthMonth! - 1, validation.birthDay!));
      }
    }

    try {
      const profile = await this.prisma.captainProfile.update({
        where: { userId: user.id },
        data,
        select: {
          id: true,
          userId: true,
          status: true,
          dateOfBirth: true,
          governorate: true,
          licenseNumber: true,
          vehicleRegistrationNumber: true,
          vehiclePlate: true,
          vehicleMake: true,
          vehicleModel: true,
          vehicleColor: true,
          nationalIdLast4: true,
        },
      });
      return profile;
    } catch (err) {
      if (err instanceof PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException({ code: 'NATIONAL_ID_DUPLICATE', message: 'National ID is already registered' });
      }
      throw err;
    }
  }

  @Post('location') async location(@CurrentUser() user: { id: string }, @Body() body: LocationDto) {
    const profile = await this.prisma.captainProfile.findUnique({ where: { userId: user.id }, select: { status: true } });
    if (!profile || profile.status !== 'ACTIVE') return { updated: false, reason: 'Captain is not approved' };
    // Keep the heartbeat in PostgreSQL as well: the orders feed filters by it.
    await this.prisma.captainProfile.update({
      where: { userId: user.id },
      data: { lastLat: body.latitude, lastLng: body.longitude, lastSeenAt: new Date() },
    });
    try {
      const updated = await this.redis.updateCaptainLocation(user.id, body.latitude, body.longitude);
      return { updated };
    } catch (error) {
      // Redis only powers nearby-captain search. The PostgreSQL heartbeat is
      // already saved, so a Redis outage must not turn this into a 500.
      const detail = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Redis captain location update failed; PostgreSQL heartbeat saved: ${detail}`);
      return { updated: false, reason: 'Location saved; live index unavailable' };
    }
  }

  /**
   * Online/offline switch for the orders feed plus the captain's own service
   * radius. The radius must stay inside the admin-configured band
   * (PricingSettings.minRadiusKm..maxRadiusKm).
   */
  @Patch('me/availability')
  async availability(@CurrentUser() user: { id: string }, @Body() body: AvailabilityDto) {
    const profile = await this.prisma.captainProfile.findUnique({
      where: { userId: user.id },
      select: { status: true },
    });
    if (!profile) throw new NotFoundException('Captain profile not found');
    if (body.isOnline && profile.status !== 'ACTIVE') {
      throw new ForbiddenException('Captain account is not approved');
    }
    const settings = await this.prisma.pricingSettings.upsert({ where: { id: 'default' }, update: {}, create: {} });
    const min = Number(settings.minRadiusKm);
    const max = Number(settings.maxRadiusKm);
    const data: { isOnline: boolean; serviceRadiusKm?: number } = { isOnline: body.isOnline };
    if (body.serviceRadiusKm !== undefined) {
      if (body.serviceRadiusKm < min || body.serviceRadiusKm > max) {
        throw new BadRequestException({
          code: 'RADIUS_OUT_OF_RANGE',
          message: `Service radius must be between ${min} and ${max} km`,
          min,
          max,
        });
      }
      data.serviceRadiusKm = body.serviceRadiusKm;
    }
    return this.prisma.captainProfile.update({
      where: { userId: user.id },
      data,
      select: { isOnline: true, serviceRadiusKm: true },
    });
  }

  /**
   * Legacy alias kept for app builds that predate `/notifications/device-token`.
   * It shares DeviceTokenDto and writes through FcmService, the single writer
   * for the DeviceToken table.
   */
  @Post('me/fcm-token')
  async registerFcmToken(@CurrentUser() user: { id: string }, @Body() body: DeviceTokenDto) {
    await this.fcm.registerFcmToken(user.id, body.token, body.platform);
    return { registered: true };
  }

  /**
   * Legacy alias for older builds. Sending the token limits the deletion to
   * this device; omitting it clears every device.
   */
  @Post('me/fcm-token/clear')
  async clearFcmToken(@CurrentUser() user: { id: string }, @Body() body: ClearDeviceTokenDto) {
    await this.fcm.clearFcmToken(user.id, body?.token);
    return { cleared: true };
  }

  @Get('wallet') async wallet(@CurrentUser() user: { id: string }) {
    const [wallet, pricing, openAdvances] = await Promise.all([
      this.prisma.wallet.findUnique({
        where: { userId: user.id },
        // Keep the `user.walletTransactions` envelope older app builds read,
        // but project only the columns the wallet screen renders instead of
        // returning every scalar on the last 50 transactions.
        select: {
          id: true,
          userId: true,
          balance: true,
          currency: true,
          updatedAt: true,
          user: {
            select: {
              id: true,
              walletTransactions: {
                orderBy: { createdAt: 'desc' },
                take: 50,
                select: {
                  id: true,
                  type: true,
                  amount: true,
                  currency: true,
                  note: true,
                  createdAt: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.pricingSettings.findUnique({ where: { id: 'default' } }),
      this.prisma.captainAdvance.aggregate({
        where: { captainId: user.id, status: CaptainAdvanceStatus.OPEN, remainingAmount: { gt: 0 } },
        _sum: { remainingAmount: true },
      }),
    ]);
    return {
      ...wallet,
      minimumWalletBalance: pricing?.minimumWalletBalance ?? 0,
      advanceDebt: Number(openAdvances._sum.remainingAmount ?? 0),
      ...(this.referrals
        ? { referral: await this.referrals.captainSummary(user.id) }
        : {}),
    };
  }
}
