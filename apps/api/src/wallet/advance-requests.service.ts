import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { AdvanceRequestStatus, AdminNotificationType, CaptainAdvanceStatus, CaptainStatus, OrderStatus, Prisma, TopUpStatus, UserRole } from '@prisma/client';
import { AdminNotificationsService } from '../admin-notifications/admin-notifications.service';
import { maxOpenTotal, perAdvanceMax } from '../common/advance-limits';
import { PrismaService } from '../prisma/prisma.service';
import { CreateAdvanceRequestDto } from './dto/create-advance-request.dto';

/**
 * Captain-facing advance requests. The captain only ASKS here — money moves
 * exclusively when an admin approves (AdminService.approveAdvanceRequest),
 * which runs the same limit checks as a direct admin grant.
 */
@Injectable()
export class AdvanceRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly adminNotifications: AdminNotificationsService,
  ) {}

  async create(userId: string, dto: CreateAdvanceRequestDto) {
    const amount = new Prisma.Decimal(dto.amount);
    if (!amount.isFinite() || amount.lte(0)) throw new BadRequestException('Amount must be positive');
    const reason = dto.reason.trim();
    if (!reason) throw new BadRequestException('Reason is required');

    const [captain, profile, pricing] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true, role: true, suspendedAt: true } }),
      this.prisma.captainProfile.findUnique({ where: { userId }, select: { status: true } }),
      this.prisma.pricingSettings.upsert({ where: { id: 'default' }, update: {}, create: {} }),
    ]);
    if (!captain || captain.role !== UserRole.CAPTAIN) throw new NotFoundException('Captain not found');
    if (captain.suspendedAt) throw new ForbiddenException('Account suspended');
    if (!profile || profile.status !== CaptainStatus.ACTIVE) {
      throw new ForbiddenException('Only approved captains can request advances');
    }

    // Eligibility is read from the CURRENT settings on every request: a new
    // captain cannot borrow before completing the configured number of trips,
    // and (optionally) before one successful wallet top-up.
    const eligibility = await this.eligibility(userId, pricing);
    if (!eligibility.eligible) {
      throw new ForbiddenException(
        eligibility.reason ?? 'You are not eligible to request an advance yet',
      );
    }

    const perOpMax = perAdvanceMax(pricing);
    if (amount.gt(perOpMax)) {
      throw new UnprocessableEntityException(`Amount exceeds manualCreditMaxAmount (${perOpMax.toFixed(2)})`);
    }

    const openTotal = await this.prisma.captainAdvance.aggregate({
      where: { captainId: userId, status: CaptainAdvanceStatus.OPEN },
      _sum: { remainingAmount: true },
    });
    const nextOpen = new Prisma.Decimal(openTotal._sum.remainingAmount ?? 0).plus(amount);
    const maxOpen = maxOpenTotal(pricing);
    if (nextOpen.gt(maxOpen)) {
      throw new UnprocessableEntityException(`Open advances total would exceed advanceMaxOpenTotal (${maxOpen.toFixed(2)})`);
    }

    // Friendly pre-check; the partial unique index on (captainId) WHERE
    // status='PENDING' is the real guard against the race (mapped to 409).
    const pending = await this.prisma.advanceRequest.findFirst({
      where: { captainId: userId, status: AdvanceRequestStatus.PENDING },
    });
    if (pending) throw new ConflictException('You already have a pending advance request');

    let request;
    try {
      request = await this.prisma.advanceRequest.create({
        data: { captainId: userId, amount, currency: pricing.currency, reason },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('You already have a pending advance request');
      }
      throw error;
    }

    // Fire-and-forget: a broken admin feed must never block the captain.
    void this.adminNotifications.create(
      AdminNotificationType.ADVANCE_REQUESTED,
      'New advance request',
      `${captain.name} requested an advance of ${amount.toFixed(2)} ${request.currency}.`,
      { requestId: request.id, captainId: userId, amount: amount.toFixed(2) },
    );

    return request;
  }

  list(userId: string) {
    return this.prisma.advanceRequest.findMany({
      where: { captainId: userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  /**
   * Advance eligibility for a captain, read from the current PricingSettings:
   * - `advanceMinCompletedTrips` = minimum DELIVERED/COMPLETED orders as captain
   * - `advanceRequiresTopUp` = at least one SUCCEEDED wallet top-up
   *
   * A minimum of 0 (or a false flag) disables that part of the rule.
   */
  private async eligibility(
    userId: string,
    pricing: { advanceMinCompletedTrips: number; advanceRequiresTopUp: boolean },
  ): Promise<{
    completedTrips: number;
    requiredTrips: number;
    hasSuccessfulTopUp: boolean;
    requiresTopUp: boolean;
    eligible: boolean;
    reason: string | null;
  }> {
    const requiredTrips = Math.max(0, pricing.advanceMinCompletedTrips ?? 0);
    const requiresTopUp = pricing.advanceRequiresTopUp === true;
    const [completedTrips, successfulTopUps] = await Promise.all([
      this.prisma.order.count({
        where: {
          captainId: userId,
          status: { in: [OrderStatus.DELIVERED, OrderStatus.COMPLETED] },
        },
      }),
      this.prisma.topUp.count({
        where: { userId, status: TopUpStatus.SUCCEEDED },
      }),
    ]);

    const hasSuccessfulTopUp = successfulTopUps > 0;
    const missingTrips = Math.max(0, requiredTrips - completedTrips);
    const eligible = missingTrips === 0 && (!requiresTopUp || hasSuccessfulTopUp);
    const reason = eligible
      ? null
      : missingTrips > 0
        ? `أكملت ${completedTrips} من ${requiredTrips} رحلة. تحتاج إلى إكمال ${missingTrips} رحلة أخرى قبل طلب السلفة.`
        : 'يلزم شحن رصيد المحفظة مرة واحدة بنجاح قبل طلب السلفة.';

    return {
      completedTrips,
      requiredTrips,
      hasSuccessfulTopUp,
      requiresTopUp,
      eligible,
      reason,
    };
  }

  /**
   * The captain's granted advances plus the pricing limits, so one call is
   * enough for the wallet screen: it renders the list, what is still open,
   * and how much can be requested right now.
   *   availableNow = min(perAdvanceMax, maxOpenTotal − openAdvanceTotal)
   */
  async advances(userId: string) {
    const [items, pricing, open] = await Promise.all([
      this.prisma.captainAdvance.findMany({
        where: { captainId: userId },
        orderBy: { createdAt: 'desc' },
        take: 50,
        include: { createdByAdmin: { select: { id: true, name: true } } },
      }),
      this.prisma.pricingSettings.upsert({ where: { id: 'default' }, update: {}, create: {} }),
      this.prisma.captainAdvance.aggregate({
        where: { captainId: userId, status: CaptainAdvanceStatus.OPEN },
        _sum: { remainingAmount: true },
      }),
    ]);

    const perOpMax = perAdvanceMax(pricing);
    const maxOpen = maxOpenTotal(pricing);
    const openTotal = new Prisma.Decimal(open._sum.remainingAmount ?? 0);
    const headroom = maxOpen.minus(openTotal);
    const available = perOpMax.lt(headroom) ? perOpMax : headroom;
    const eligibility = await this.eligibility(userId, pricing);

    return {
      items,
      perAdvanceMax: perOpMax.toNumber(),
      maxOpenTotal: maxOpen.toNumber(),
      openAdvanceTotal: openTotal.toNumber(),
      availableNow: (available.isNegative() ? new Prisma.Decimal(0) : available).toNumber(),
      completedTrips: eligibility.completedTrips,
      requiredTrips: eligibility.requiredTrips,
      hasSuccessfulTopUp: eligibility.hasSuccessfulTopUp,
      requiresTopUp: eligibility.requiresTopUp,
      eligible: eligibility.eligible,
      ineligibleReason: eligibility.reason,
    };
  }

  async cancel(userId: string, requestId: string) {
    const result = await this.prisma.advanceRequest.updateMany({
      where: { id: requestId, captainId: userId, status: AdvanceRequestStatus.PENDING },
      data: { status: AdvanceRequestStatus.CANCELLED },
    });
    if (!result.count) throw new NotFoundException('No pending advance request found');
    return this.prisma.advanceRequest.findUnique({ where: { id: requestId } });
  }
}
