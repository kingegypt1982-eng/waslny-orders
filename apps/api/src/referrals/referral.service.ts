import { randomInt } from 'crypto';
import {
  BadRequestException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { CaptainStatus, Prisma, ReferralRewardStatus, ReferralStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateReferralSettingsDto } from './dto/update-referral-settings.dto';

export const REFERRAL_CODE_PREFIX = 'WSL';
/** No I, L, O, 0 or 1: they are easy to confuse with other characters. */
export const REFERRAL_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const REFERRAL_CODE_LENGTH = 6;
export const REFERRAL_BONUS_NOTE = 'مكافأة إحالة كابتن';

export const REFERRAL_DEFAULTS = {
  enabled: false,
  rewardAmount: 50,
  referralsPerReward: 10,
  qualifyingTrips: 3,
  maxRewardsPerCaptain: 5 as number | null,
} as const;

export interface ReferralConfig {
  enabled: boolean;
  rewardAmount: Prisma.Decimal;
  referralsPerReward: number;
  qualifyingTrips: number;
  maxRewardsPerCaptain: number | null;
}

export interface ReferralSettingsView {
  id: string;
  enabled: boolean;
  rewardAmount: Prisma.Decimal;
  referralsPerReward: number;
  qualifyingTrips: number;
  maxRewardsPerCaptain: number | null;
  activatedAt: Date | null;
  updatedAt: Date | null;
}

export interface QualifyInput {
  referredCaptainId: string;
  /** The invited captain's totalTrips after the completion being processed. */
  totalTrips: number;
  now?: Date;
}

export type QualifyOutcome = {
  status: 'skipped' | 'pending' | 'qualified' | 'void' | 'paid';
  referralId?: string;
  reason?: string;
  paidRewardIds: string[];
};

export interface ReferralCodeOwner {
  referrerId: string;
  code: string;
}

/** Stable uppercase code: WSL + 6 unambiguous characters. */
export function generateReferralCode(): string {
  let suffix = '';
  for (let i = 0; i < REFERRAL_CODE_LENGTH; i += 1) {
    suffix += REFERRAL_CODE_ALPHABET[randomInt(REFERRAL_CODE_ALPHABET.length)];
  }
  return `${REFERRAL_CODE_PREFIX}${suffix}`;
}

export function normaliseReferralCode(value: string | null | undefined): string {
  return (value ?? '').trim().toUpperCase();
}

export function isValidReferralCode(value: string): boolean {
  if (value.length !== REFERRAL_CODE_PREFIX.length + REFERRAL_CODE_LENGTH) return false;
  if (!value.startsWith(REFERRAL_CODE_PREFIX)) return false;
  return [...value.slice(REFERRAL_CODE_PREFIX.length)].every((char) => REFERRAL_CODE_ALPHABET.includes(char));
}

/** Digits only, so 0100…, +20100… and spaced formats compare equal. */
function phoneDigits(value: string | null | undefined): string {
  return (value ?? '').replace(/\D/g, '');
}

export function samePhone(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = phoneDigits(a);
  const right = phoneDigits(b);
  if (!left || !right) return false;
  return left === right || left.endsWith(right) || right.endsWith(left);
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

/**
 * Captain referral programme: code generation, registration, qualification
 * and reward payout.
 *
 * `qualify` never opens its own transaction: it receives the transaction that
 * completed the order so the trip count, referral status and wallet credit all
 * commit or roll back together. Disabling the programme only defers the payout:
 * qualified referrals keep their PENDING batches which are paid by the next
 * qualifying completion after the programme is enabled again.
 */
@Injectable()
export class ReferralService {
  private readonly logger = new Logger(ReferralService.name);

  constructor(private readonly prisma: PrismaService) {}

  settings(): Promise<ReferralSettingsView | null> {
    return this.prisma.referralSettings.findUnique({ where: { id: 'default' } });
  }

  async config(): Promise<ReferralConfig> {
    const settings = await this.settings();
    return {
      enabled: settings?.enabled ?? REFERRAL_DEFAULTS.enabled,
      rewardAmount: settings?.rewardAmount ?? new Prisma.Decimal(REFERRAL_DEFAULTS.rewardAmount),
      referralsPerReward: settings?.referralsPerReward ?? REFERRAL_DEFAULTS.referralsPerReward,
      qualifyingTrips: settings?.qualifyingTrips ?? REFERRAL_DEFAULTS.qualifyingTrips,
      maxRewardsPerCaptain:
        settings === null ? REFERRAL_DEFAULTS.maxRewardsPerCaptain : settings.maxRewardsPerCaptain,
    };
  }

  async updateSettings(input: UpdateReferralSettingsDto) {
    const current = await this.prisma.referralSettings.upsert({
      where: { id: 'default' },
      update: {},
      create: {},
    });
    const enabling = input.enabled === true && !current.enabled;
    return this.prisma.referralSettings.update({
      where: { id: 'default' },
      data: {
        ...input,
        ...(enabling ? { activatedAt: new Date() } : {}),
      },
    });
  }

  /** Returns the captain's code, generating one lazily for older captains. */
  async ensureCode(userId: string): Promise<string | null> {
    const profile = await this.prisma.captainProfile.findUnique({
      where: { userId },
      select: { referralCode: true },
    });
    if (!profile) return null;
    if (profile.referralCode) return profile.referralCode;

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = generateReferralCode();
      try {
        const claimed = await this.prisma.captainProfile.updateMany({
          where: { userId, referralCode: null },
          data: { referralCode: code },
        });
        if (claimed.count) return code;
        const current = await this.prisma.captainProfile.findUnique({
          where: { userId },
          select: { referralCode: true },
        });
        if (current?.referralCode) return current.referralCode;
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
      }
    }
    this.logger.warn(`Could not allocate a referral code for captain ${userId}`);
    return null;
  }

  /**
   * Validates the code supplied at captain sign-up. All messages are Arabic
   * because the mobile app shows them directly.
   */
  async resolveReferrer(
    rawCode: string,
    referredPhone: string | null | undefined,
  ): Promise<ReferralCodeOwner> {
    const code = normaliseReferralCode(rawCode);
    if (!isValidReferralCode(code)) {
      throw new BadRequestException({
        code: 'REFERRAL_CODE_INVALID',
        message: 'كود الإحالة غير صالح',
      });
    }

    const profile = await this.prisma.captainProfile.findUnique({
      where: { referralCode: code },
      select: {
        userId: true,
        status: true,
        user: { select: { phone: true, suspendedAt: true } },
      },
    });
    if (!profile) {
      throw new BadRequestException({
        code: 'REFERRAL_CODE_NOT_FOUND',
        message: 'كود الإحالة غير موجود',
      });
    }
    if (profile.status !== 'ACTIVE' || profile.user?.suspendedAt) {
      throw new BadRequestException({
        code: 'REFERRAL_REFERRER_INACTIVE',
        message: 'صاحب كود الإحالة غير مفعّل حالياً',
      });
    }
    if (samePhone(profile.user?.phone, referredPhone)) {
      throw new BadRequestException({
        code: 'REFERRAL_SAME_PHONE',
        message: 'لا يمكن استخدام كود إحالة لرقم هاتف مطابق',
      });
    }
    return { referrerId: profile.userId, code };
  }

  /** Links a newly registered captain to their referrer. */
  async registerReferral(input: {
    referrerId: string;
    referredCaptainId: string;
    code: string;
  }): Promise<void> {
    if (input.referrerId === input.referredCaptainId) return;
    try {
      await this.prisma.captainReferral.create({
        data: {
          referrerId: input.referrerId,
          referredCaptainId: input.referredCaptainId,
          referralCode: input.code,
        },
      });
    } catch (error) {
      // A captain can only be referred once; a duplicate is a no-op.
      if (isUniqueViolation(error)) return;
      throw error;
    }
  }

  /**
   * Runs inside the completion transaction. It first advances the invited
   * captain's referral when the qualifying trip count is reached (or voids it
   * on a phone/national-id collision), then pays any rewards that became due
   * while the programme was disabled.
   */
  async qualify(
    tx: Prisma.TransactionClient,
    input: QualifyInput,
  ): Promise<QualifyOutcome> {
    const now = input.now ?? new Date();
    const config = await this.readConfig(tx);
    let outcome: QualifyOutcome = { status: 'skipped', paidRewardIds: [] };

    const referral = await tx.captainReferral.findUnique({
      where: { referredCaptainId: input.referredCaptainId },
      select: {
        id: true,
        referrerId: true,
        status: true,
        referredCaptain: {
          select: {
            phone: true,
            captain: { select: { nationalIdHash: true } },
          },
        },
        referrer: {
          select: {
            phone: true,
            suspendedAt: true,
            captain: { select: { status: true, nationalIdHash: true } },
          },
        },
      },
    });

    if (referral && referral.status === ReferralStatus.PENDING) {
      if (input.totalTrips < config.qualifyingTrips) {
        outcome = { status: 'pending', referralId: referral.id, paidRewardIds: [] };
      } else {
        const voidReason = this.voidReason(referral);
        if (voidReason) {
          const voided = await tx.captainReferral.updateMany({
            where: { id: referral.id, status: ReferralStatus.PENDING },
            data: { status: ReferralStatus.VOID, voidedAt: now, voidReason },
          });
          if (voided.count) {
            outcome = {
              status: 'void',
              referralId: referral.id,
              reason: voidReason,
              paidRewardIds: [],
            };
          }
        } else {
          const qualified = await tx.captainReferral.updateMany({
            where: { id: referral.id, status: ReferralStatus.PENDING },
            data: { status: ReferralStatus.QUALIFIED, qualifiedAt: now },
          });
          if (qualified.count) {
            const qualifiedCount = await tx.captainReferral.count({
              where: {
                referrerId: referral.referrerId,
                status: ReferralStatus.QUALIFIED,
              },
            });
            await this.ensureBatches(tx, referral.referrerId, qualifiedCount, config);
            outcome = {
              status: 'qualified',
              referralId: referral.id,
              paidRewardIds: [],
            };
          }
        }
      }
    }

    if (config.enabled) {
      const paidRewardIds = await this.payPendingRewards(tx, config, now);
      if (paidRewardIds.length) {
        outcome = {
          ...outcome,
          status: outcome.status === 'qualified' ? 'paid' : outcome.status,
          paidRewardIds,
        };
      }
    }

    return outcome;
  }

  private async readConfig(tx: Prisma.TransactionClient): Promise<ReferralConfig> {
    const settings = await tx.referralSettings.findUnique({ where: { id: 'default' } });
    return {
      enabled: settings?.enabled ?? REFERRAL_DEFAULTS.enabled,
      rewardAmount: settings?.rewardAmount ?? new Prisma.Decimal(REFERRAL_DEFAULTS.rewardAmount),
      referralsPerReward: settings?.referralsPerReward ?? REFERRAL_DEFAULTS.referralsPerReward,
      qualifyingTrips: settings?.qualifyingTrips ?? REFERRAL_DEFAULTS.qualifyingTrips,
      maxRewardsPerCaptain:
        settings === null ? REFERRAL_DEFAULTS.maxRewardsPerCaptain : settings.maxRewardsPerCaptain,
    };
  }

  /**
   * Creates one PENDING batch per full group of `referralsPerReward` qualified
   * referrals, skipping batches that already exist and stopping at the cap. It
   * runs in the same transaction as the qualification that triggered it, so it
   * must not rely on catching a unique-violation: on PostgreSQL any failed
   * statement aborts the whole interactive transaction. `createMany` with
   * `skipDuplicates` keeps concurrent calculations safe without raising.
   */
  private async ensureBatches(
    tx: Prisma.TransactionClient,
    referrerId: string,
    qualifiedCount: number,
    config: ReferralConfig,
  ): Promise<void> {
    const due = Math.floor(qualifiedCount / config.referralsPerReward);
    const target =
      config.maxRewardsPerCaptain === null
        ? due
        : Math.min(due, config.maxRewardsPerCaptain);
    if (target <= 0) return;

    const existing = await tx.captainReferralReward.count({ where: { referrerId } });
    const data: Prisma.CaptainReferralRewardCreateManyInput[] = [];
    for (let batchNumber = existing + 1; batchNumber <= target; batchNumber += 1) {
      data.push({
        referrerId,
        batchNumber,
        amount: config.rewardAmount,
        referralsPerReward: config.referralsPerReward,
        status: ReferralRewardStatus.PENDING,
      });
    }
    if (!data.length) return;
    await tx.captainReferralReward.createMany({ data, skipDuplicates: true });
  }

  private voidReason(referral: {
    referredCaptain: { phone: string | null; captain: { nationalIdHash: string | null } | null } | null;
    referrer: {
      phone: string | null;
      suspendedAt: Date | null;
      captain: { status: string; nationalIdHash: string | null } | null;
    } | null;
  }): string | null {
    const referrer = referral.referrer;
    if (!referrer || referrer.suspendedAt || referrer.captain?.status !== CaptainStatus.ACTIVE) {
      return 'REFERRER_INACTIVE';
    }
    if (samePhone(referrer.phone, referral.referredCaptain?.phone)) {
      return 'SAME_PHONE';
    }
    const referrerHash = referrer.captain?.nationalIdHash;
    const referredHash = referral.referredCaptain?.captain?.nationalIdHash;
    if (referrerHash && referredHash && referrerHash === referredHash) {
      return 'SAME_NATIONAL_ID';
    }
    return null;
  }

  /**
   * Pays up to 50 PENDING batches for currently eligible referrers only
   * (unsuspended + approved captain), so ineligible batches cannot consume the
   * page and starve the rest. Each row is claimed with a status-guarded
   * updateMany before the wallet is touched, so two concurrent completions can
   * never credit the same batch twice. The per-referrer cap is also enforced by
   * an atomic increment on CaptainProfile.referralRewardsPaid. An ineligible
   * referrer keeps the batch PENDING and it is paid once they become eligible
   * again; CAPPED is reserved for the cap.
   */
  private async payPendingRewards(
    tx: Prisma.TransactionClient,
    config: ReferralConfig,
    now: Date,
  ): Promise<string[]> {
    const pending = await tx.captainReferralReward.findMany({
      where: {
        status: ReferralRewardStatus.PENDING,
        referrer: {
          suspendedAt: null,
          captain: { status: CaptainStatus.ACTIVE },
        },
      },
      orderBy: { createdAt: 'asc' },
      take: 50,
      select: {
        id: true,
        referrerId: true,
        amount: true,
      },
    });

    const paid: string[] = [];
    for (const reward of pending) {
      const claimed = await tx.captainReferralReward.updateMany({
        where: { id: reward.id, status: ReferralRewardStatus.PENDING },
        data: { status: ReferralRewardStatus.PAID, paidAt: now },
      });
      if (!claimed.count) continue;

      // Defensive re-check: the referrer may have been suspended between the
      // filter above and this claim. Revert to PENDING so it is retried later.
      const referrer = await tx.user.findUnique({
        where: { id: reward.referrerId },
        select: {
          suspendedAt: true,
          captain: { select: { status: true } },
        },
      });
      if (!referrer || referrer.suspendedAt || referrer.captain?.status !== CaptainStatus.ACTIVE) {
        await tx.captainReferralReward.updateMany({
          where: { id: reward.id },
          data: { status: ReferralRewardStatus.PENDING, paidAt: null },
        });
        continue;
      }

      const withinCap = await this.claimRewardSlot(tx, reward.referrerId, config.maxRewardsPerCaptain);
      if (!withinCap) {
        await tx.captainReferralReward.updateMany({
          where: { id: reward.id },
          data: { status: ReferralRewardStatus.CAPPED, paidAt: null },
        });
        continue;
      }

      await tx.wallet.upsert({
        where: { userId: reward.referrerId },
        create: { userId: reward.referrerId, balance: reward.amount },
        update: { balance: { increment: reward.amount } },
      });
      const transaction = await tx.walletTransaction.create({
        data: {
          userId: reward.referrerId,
          type: 'REFERRAL_BONUS',
          amount: reward.amount,
          currency: 'EGP',
          note: REFERRAL_BONUS_NOTE,
        },
        select: { id: true },
      });
      await tx.captainReferralReward.updateMany({
        where: { id: reward.id },
        data: { walletTransactionId: transaction.id },
      });
      paid.push(reward.id);
    }
    return paid;
  }

  private async claimRewardSlot(
    tx: Prisma.TransactionClient,
    referrerId: string,
    cap: number | null,
  ): Promise<boolean> {
    if (cap === null) {
      const profiled = await tx.captainProfile.updateMany({
        where: { userId: referrerId },
        data: { referralRewardsPaid: { increment: 1 } },
      });
      return profiled.count > 0;
    }
    const claimed = await tx.captainProfile.updateMany({
      where: { userId: referrerId, referralRewardsPaid: { lt: cap } },
      data: { referralRewardsPaid: { increment: 1 } },
    });
    return claimed.count > 0;
  }

  /** Referral block returned by GET /captains/me and GET /captains/wallet. */
  async captainSummary(userId: string) {
    const [code, config, invitedCount, qualifiedCount, paidRewards, pendingRewards, earned, recent] =
      await Promise.all([
        this.ensureCode(userId),
        this.config(),
        this.prisma.captainReferral.count({ where: { referrerId: userId } }),
        this.prisma.captainReferral.count({
          where: { referrerId: userId, status: ReferralStatus.QUALIFIED },
        }),
        this.prisma.captainReferralReward.count({
          where: { referrerId: userId, status: ReferralRewardStatus.PAID },
        }),
        this.prisma.captainReferralReward.count({
          where: { referrerId: userId, status: ReferralRewardStatus.PENDING },
        }),
        this.prisma.captainReferralReward.aggregate({
          where: { referrerId: userId, status: ReferralRewardStatus.PAID },
          _sum: { amount: true },
        }),
        this.prisma.captainReferral.findMany({
          where: { referrerId: userId },
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: {
            id: true,
            status: true,
            createdAt: true,
            qualifiedAt: true,
            referredCaptain: { select: { name: true } },
          },
        }),
      ]);

    const dueBatches = Math.floor(qualifiedCount / config.referralsPerReward);
    const capReached =
      config.maxRewardsPerCaptain !== null && dueBatches >= config.maxRewardsPerCaptain;
    const remainder = qualifiedCount % config.referralsPerReward;
    const nextRewardIn = capReached ? 0 : config.referralsPerReward - remainder;

    return {
      code,
      enabled: config.enabled,
      rewardAmount: Number(config.rewardAmount),
      referralsPerReward: config.referralsPerReward,
      qualifyingTrips: config.qualifyingTrips,
      maxRewardsPerCaptain: config.maxRewardsPerCaptain,
      invitedCount,
      qualifiedCount,
      paidRewards,
      pendingRewards,
      nextRewardIn,
      totalEarned: Number(earned._sum.amount ?? 0),
      recent,
    };
  }

  /** Admin read model for GET /admin/referrals. */
  async overview() {
    const [settings, config, total, pending, qualified, voided, paid, earned, recent, top] =
      await Promise.all([
        this.settings(),
        this.config(),
        this.prisma.captainReferral.count(),
        this.prisma.captainReferral.count({ where: { status: ReferralStatus.PENDING } }),
        this.prisma.captainReferral.count({ where: { status: ReferralStatus.QUALIFIED } }),
        this.prisma.captainReferral.count({ where: { status: ReferralStatus.VOID } }),
        this.prisma.captainReferralReward.count({
          where: { status: ReferralRewardStatus.PAID },
        }),
        this.prisma.captainReferralReward.aggregate({
          where: { status: ReferralRewardStatus.PAID },
          _sum: { amount: true },
        }),
        this.prisma.captainReferral.findMany({
          orderBy: { createdAt: 'desc' },
          take: 25,
          select: {
            id: true,
            referralCode: true,
            status: true,
            createdAt: true,
            qualifiedAt: true,
            voidedAt: true,
            voidReason: true,
            referrer: { select: { id: true, name: true, email: true } },
            referredCaptain: { select: { id: true, name: true, email: true } },
          },
        }),
        this.prisma.captainReferralReward.groupBy({
          by: ['referrerId'],
          where: { status: ReferralRewardStatus.PAID },
          _count: { _all: true },
          _sum: { amount: true },
          orderBy: { _sum: { amount: 'desc' } },
          take: 5,
        }),
      ]);

    const topIds = top.map((row) => row.referrerId);
    const referrers = topIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: topIds } },
          select: { id: true, name: true, email: true },
        })
      : [];
    const nameById = new Map(referrers.map((user) => [user.id, user]));

    return {
      settings: {
        id: settings?.id ?? 'default',
        enabled: config.enabled,
        rewardAmount: config.rewardAmount,
        referralsPerReward: config.referralsPerReward,
        qualifyingTrips: config.qualifyingTrips,
        maxRewardsPerCaptain: config.maxRewardsPerCaptain,
        activatedAt: settings?.activatedAt ?? null,
        updatedAt: settings?.updatedAt ?? null,
      },
      stats: {
        total,
        pending,
        qualified,
        voided,
        paidRewards: paid,
        totalPaidAmount: Number(earned._sum.amount ?? 0),
        activeReferrers: top.length,
      },
      recent,
      topReferrers: top.map((row) => ({
        referrerId: row.referrerId,
        referrer: nameById.get(row.referrerId) ?? null,
        rewardCount: row._count._all,
        totalAmount: Number(row._sum.amount ?? 0),
      })),
    };
  }
}
