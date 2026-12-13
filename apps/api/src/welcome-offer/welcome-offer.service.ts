import {
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { NotificationType, Prisma } from '@prisma/client';
import { FcmService } from '../firebase/fcm.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateWelcomeOfferSettingsDto } from './dto/update-welcome-offer-settings.dto';
import { WelcomeOfferCandidatesQueryDto } from './dto/welcome-offer-candidates-query.dto';

export const WELCOME_BONUS_NOTE = 'بونص ترحيب — عرض أول 50 كابتن';

export type GrantOutcome =
  | { granted: true; reason: 'granted'; grant: WelcomeBonusGrantView }
  | {
      granted: false;
      reason: 'disabled' | 'limit_reached' | 'already_granted';
      grant?: WelcomeBonusGrantView;
    };

export interface WelcomeBonusGrantView {
  id: string;
  captainId: string;
  bonusAmount: Prisma.Decimal;
  promoCommissionPercent: Prisma.Decimal;
  grantedAt: Date;
  promoEndsAt: Date;
  grantedByAdminId: string | null;
}

const grantSelect = {
  id: true,
  captainId: true,
  bonusAmount: true,
  promoCommissionPercent: true,
  grantedAt: true,
  promoEndsAt: true,
  grantedByAdminId: true,
} as const;

/**
 * Welcome-offer settings, atomic grants and the admin read model.
 *
 * The bonus is a normal wallet credit with a distinct WELCOME_BONUS ledger
 * type. There is no cash payout yet, so no separate non-withdrawable balance
 * is kept; if a payout feature is added later the bonus ledger rows are the
 * audit trail needed to separate it.
 */
@Injectable()
export class WelcomeOfferService {
  private readonly logger = new Logger(WelcomeOfferService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly fcm: FcmService,
  ) {}

  settings() {
    return this.prisma.welcomeOfferSettings.upsert({
      where: { id: 'default' },
      update: {},
      create: {},
    });
  }

  async updateSettings(input: UpdateWelcomeOfferSettingsDto) {
    const current = await this.settings();
    const enabling = input.enabled === true && !current.enabled;
    return this.prisma.welcomeOfferSettings.update({
      where: { id: 'default' },
      data: {
        ...input,
        ...(enabling ? { activatedAt: new Date() } : {}),
      },
    });
  }

  /**
   * Grants the welcome bonus at most once per captain and never beyond the
   * configured cap. The guarded `updateMany` claims one slot atomically; the
   * unique captainId rolls that slot back when two requests race for the same
   * captain, so neither the counter nor the wallet can be credited twice.
   */
  async ensureGrant(
    captainId: string,
    grantedByAdminId: string | null = null,
    now: Date = new Date(),
  ): Promise<GrantOutcome> {
    let outcome: GrantOutcome;
    try {
      outcome = await this.prisma.$transaction(async (tx) => {
        const settings = await tx.welcomeOfferSettings.upsert({
          where: { id: 'default' },
          update: {},
          create: {},
        });
        if (!settings.enabled) {
          return { granted: false, reason: 'disabled' } as const;
        }

        const existing = await tx.welcomeBonusGrant.findUnique({
          where: { captainId },
          select: grantSelect,
        });
        if (existing) {
          return {
            granted: false,
            reason: 'already_granted',
            grant: existing,
          } as const;
        }

        const claim = await tx.welcomeOfferSettings.updateMany({
          where: {
            id: 'default',
            enabled: true,
            grantedCount: { lt: settings.captainLimit },
          },
          data: { grantedCount: { increment: 1 } },
        });
        if (!claim.count) {
          return { granted: false, reason: 'limit_reached' } as const;
        }

        const promoEndsAt = new Date(
          now.getTime() + settings.durationDays * 24 * 60 * 60 * 1000,
        );
        const grant = await tx.welcomeBonusGrant.create({
          data: {
            captainId,
            bonusAmount: settings.bonusAmount,
            promoCommissionPercent: settings.promoCommissionPercent,
            grantedAt: now,
            promoEndsAt,
            grantedByAdminId,
          },
          select: grantSelect,
        });

        await tx.wallet.upsert({
          where: { userId: captainId },
          create: { userId: captainId, balance: grant.bonusAmount },
          update: { balance: { increment: grant.bonusAmount } },
        });
        await tx.walletTransaction.create({
          data: {
            userId: captainId,
            type: 'WELCOME_BONUS',
            amount: grant.bonusAmount,
            currency: 'EGP',
            note: WELCOME_BONUS_NOTE,
          },
        });

        return { granted: true, reason: 'granted', grant } as const;
      });
    } catch (error) {
      // Two concurrent grants for the same captain: the loser hits the unique
      // captainId index. Its counter increment was part of the same
      // transaction and is rolled back, so only the winner is counted.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const existing = await this.prisma.welcomeBonusGrant.findUnique({
          where: { captainId },
          select: grantSelect,
        });
        return {
          granted: false,
          reason: 'already_granted',
          ...(existing ? { grant: existing } : {}),
        };
      }
      throw error;
    }

    if (outcome.granted) await this.announce(captainId, outcome.grant);
    return outcome;
  }

  async overview() {
    const now = new Date();
    const [settings, grantedCount, total, promoCaptains] = await Promise.all([
      this.settings(),
      this.prisma.welcomeBonusGrant.count(),
      this.prisma.welcomeBonusGrant.aggregate({
        _sum: { bonusAmount: true },
      }),
      this.prisma.welcomeBonusGrant.findMany({
        where: { promoEndsAt: { gte: now } },
        orderBy: { promoEndsAt: 'asc' },
        select: {
          ...grantSelect,
          captain: { select: { id: true, name: true, email: true } },
        },
      }),
    ]);

    return {
      settings,
      stats: {
        grantedCount,
        captainLimit: settings.captainLimit,
        remaining: Math.max(0, settings.captainLimit - grantedCount),
        totalBonusAmount: Number(total._sum.bonusAmount ?? 0),
        activePromoCount: promoCaptains.length,
      },
      promoCaptains,
    };
  }

  async candidates(query: WelcomeOfferCandidatesQueryDto) {
    const search = (query.search ?? '').trim();
    const take = Math.min(Math.max(query.take ?? 50, 1), 200);
    return this.prisma.user.findMany({
      where: {
        role: 'CAPTAIN',
        captain: { status: 'ACTIVE' },
        welcomeBonusGrant: { is: null },
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' as const } },
                { email: { contains: search, mode: 'insensitive' as const } },
                { phone: { contains: search } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: 'asc' },
      take,
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        createdAt: true,
        captain: { select: { vehicleType: true, vehiclePlate: true, approvedAt: true } },
      },
    });
  }

  /** Manual grant for a captain approved before the offer was enabled. */
  async grantToCaptain(captainId: string, adminId: string): Promise<GrantOutcome> {
    const user = await this.prisma.user.findUnique({
      where: { id: captainId },
      select: {
        id: true,
        role: true,
        captain: { select: { status: true } },
      },
    });
    if (!user || user.role !== 'CAPTAIN' || !user.captain) {
      throw new NotFoundException('Captain not found');
    }
    if (user.captain.status !== 'ACTIVE') {
      throw new UnprocessableEntityException('Captain is not active');
    }
    return this.ensureGrant(captainId, adminId);
  }

  private async announce(captainId: string, grant: WelcomeBonusGrantView) {
    const amount = Number(grant.bonusAmount).toFixed(2);
    const percent = Number(grant.promoCommissionPercent);
    const days = Math.round(
      (grant.promoEndsAt.getTime() - grant.grantedAt.getTime()) /
        (24 * 60 * 60 * 1000),
    );
    const title = 'تم منحك بونص ترحيب';
    const body = `أضفنا ${amount} جنيه بونص ترحيب إلى محفظتك، وعمولتك ${percent}% لمدة ${days} يوماً.`;

    try {
      await this.notifications.create(
        captainId,
        title,
        body,
        NotificationType.PAYMENT,
        {
          screen: 'WALLET',
          welcomeOfferGrantId: grant.id,
          promoEndsAt: grant.promoEndsAt.toISOString(),
        },
      );
    } catch (error) {
      this.logger.warn(
        `Welcome bonus notification was not stored (${error instanceof Error ? error.name : 'UnknownError'})`,
      );
    }

    try {
      void this.fcm
        .notifyUser(captainId, title, body, {
          type: 'welcome_bonus',
          screen: 'WALLET',
        })
        .catch(() => undefined);
    } catch {
      // Push is best-effort and must never fail the grant.
    }
  }
}
