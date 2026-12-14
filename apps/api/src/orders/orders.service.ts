import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional, UnprocessableEntityException } from '@nestjs/common';
import { CaptainStatus, EventActor, NotificationType, OrderStatus, PolicyAcknowledgementType, Prisma, ProofType, PurchaseInvoiceStatus, ShipmentCategory, UserRole, WalletTransactionType, CommissionRefundStatus, CommissionRefundSource, CommissionRefundCase } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.module';
import { NotificationsService } from '../notifications/notifications.service';
import { OrderEventsService } from '../order-events/order-events.service';
import { PoliciesService } from '../policies/policies.service';
import { POLICY_VERSION } from '../policies/policy-content.v1';
import { ChatService } from '../firebase/chat.service';
import { FcmService } from '../firebase/fcm.service';
import { ReferralService } from '../referrals/referral.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { SubmitInvoiceDto } from './dto/submit-invoice.dto';
import { RespondInvoiceDto } from './dto/respond-invoice.dto';
import { QuoteOrderDto } from './dto/quote-order.dto';
import { RateOrderDto } from './dto/rate-order.dto';
import { ListOrdersQueryDto } from './dto/list-orders-query.dto';
import {
  DEFAULT_MAX_RADIUS_KM,
  DEFAULT_MIN_RADIUS_KM,
  ORDER_SEARCH_EXPIRY_MINUTES,
  requiresInvoicePhoto,
  resolveOrderAutoCompleteMinutes,
  resolvePublicApiUrl,
} from './orders.constants';
import {
  buildOrderProofKey,
  isOrderProofKeyForOrder,
  normalizeOrderProofKey,
  ProofPhotoInput,
  proofContentTypeFromKey,
  validateProofPhoto,
} from './proof-upload';
import { StorageService } from '../storage/storage.service';
import { OrderProofStorageService } from '../storage/order-proof-storage.service';
import { PROOF_FILE_UNAVAILABLE_MESSAGE } from '../storage/object-storage';
import { belongsToCaptain, storedDocumentKey } from '../storage/document-types';
import {
  commissionForPrice,
  effectiveCommissionPercent,
  isPromoActive,
} from '../welcome-offer/commission';

const radians = (degrees: number) => degrees * Math.PI / 180;

export function distanceKm(fromLat: number, fromLon: number, toLat: number, toLon: number) {
  const deltaLat = radians(toLat - fromLat);
  const deltaLon = radians(toLon - fromLon);
  const arc = Math.sin(deltaLat / 2) ** 2 + Math.cos(radians(fromLat)) * Math.cos(radians(toLat)) * Math.sin(deltaLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(arc), Math.sqrt(1 - arc));
}

const round2 = (value: number) => Math.round(value * 100) / 100;

const ratingLogger = new Logger('OrderRating');

/** Statuses where a captain is on the way and must keep sending location. */
export const ACTIVE_TRIP_STATUSES: OrderStatus[] = [
  OrderStatus.ACCEPTED,
  OrderStatus.ARRIVED_AT_PICKUP,
  OrderStatus.PICKED_UP,
  OrderStatus.ON_THE_WAY,
];

/**
 * Statuses where the client may still need to call the captain. Once the trip
 * is COMPLETED or CANCELLED the phone number is no longer exposed in the
 * public captain card (the captain and admins still see it).
 */
const CAPTAIN_CONTACT_STATUSES: OrderStatus[] = [
  ...ACTIVE_TRIP_STATUSES,
  OrderStatus.DELIVERED,
];

/**
 * Fields the order lists need. `select` keeps the response leaner than the
 * previous `include: { client, captain }`, which returned every user column
 * (including sensitive ones) for each row.
 */
const ORDER_LIST_SELECT = {
  id: true,
  reference: true,
  clientId: true,
  captainId: true,
  status: true,
  pickupLabel: true,
  pickupLatitude: true,
  pickupLongitude: true,
  deliveryLabel: true,
  deliveryLatitude: true,
  deliveryLongitude: true,
  category: true,
  description: true,
  recipientName: true,
  recipientPhone: true,
  distanceKm: true,
  price: true,
  commission: true,
  createdAt: true,
  updatedAt: true,
  acceptedAt: true,
  deliveredAt: true,
  completedAt: true,
  estimatedBudget: true,
  client: { select: { id: true, name: true, phone: true } },
  captain: { select: { id: true, name: true, phone: true } },
} satisfies Prisma.OrderSelect;

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly notifications: NotificationsService,
    private readonly orderEvents: OrderEventsService,
    private readonly policies: PoliciesService,
    private readonly chat: ChatService,
    private readonly fcm: FcmService,
    private readonly storage: StorageService,
    private readonly proofStorage: OrderProofStorageService,
    @Optional() private readonly referrals?: ReferralService,
  ) {}

  /** Best-effort notification: never breaks the order flow. */
  private async notify(
    userId: string,
    title: string,
    body: string,
    type: NotificationType = NotificationType.ORDER,
    metadata?: Prisma.InputJsonValue,
  ) {
    try {
      await this.notifications.create(userId, title, body, type, metadata);
    } catch {
      // Notifications are non-critical; order state is authoritative in PostgreSQL.
    }
  }

  private notifyClient(order: { clientId: string; reference: string; id: string }, title: string, body: string) {
    return this.notify(order.clientId, title, body, NotificationType.ORDER, { orderId: order.id });
  }

  /**
   * Returns a previously reserved commission to the captain's wallet.
   * Must be called inside a transaction after the order row was updated.
   */
  private refundCommission(
    tx: Prisma.TransactionClient,
    captainId: string,
    order: { id: string; commission: unknown },
    note: string,
  ) {
    const amount = new Prisma.Decimal(order.commission as number);
    return (async () => {
      await tx.wallet.update({ where: { userId: captainId }, data: { balance: { increment: amount } } });
      await tx.walletTransaction.create({
        data: { userId: captainId, orderId: order.id, type: WalletTransactionType.COMMISSION_REFUND, amount, note },
      });
    })();
  }

  /**
   * Returns the configured commission refund delay in hours (defaults to 24).
   * A delay of 0 means an immediate refund (legacy behaviour).
   */
  private async commissionRefundDelayHours(): Promise<number> {
    const settings = await this.prisma.pricingSettings.upsert({
      where: { id: 'default' },
      update: {},
      create: {},
    });
    return Number(settings.commissionRefundDelayHours ?? 24);
  }

  /**
   * Creates a PENDING CommissionRefundCase with a due time for a delayed refund.
   * Amount is taken from the actual ORDER_COMMISSION wallet transaction for the
   * same order/captain (absolute value), falling back to order.commission only if
   * no such transaction exists. Idempotent on (orderId,captainId,source).
   */
  private async createCommissionRefundCase(
    tx: Prisma.TransactionClient,
    order: { id: string; captainId: string | null; commission: unknown; currency?: string },
    source: CommissionRefundSource,
    delayHours: number,
  ): Promise<CommissionRefundCase> {
    if (!order.captainId) {
      throw new Error('Cannot create commission refund case without captainId');
    }
    const existing = await tx.commissionRefundCase.findUnique({
      where: { orderId_captainId_source: { orderId: order.id, captainId: order.captainId, source } },
    });
    if (existing) return existing;

    const commissionTx = await tx.walletTransaction.findFirst({
      where: { orderId: order.id, userId: order.captainId, type: WalletTransactionType.ORDER_COMMISSION },
      orderBy: { createdAt: 'desc' },
      select: { amount: true },
    });
    const amount = commissionTx
      ? new Prisma.Decimal(commissionTx.amount).abs()
      : new Prisma.Decimal(order.commission as number);

    const dueAt = new Date(Date.now() + delayHours * 60 * 60 * 1000);
    try {
      return await tx.commissionRefundCase.create({
        data: {
          orderId: order.id,
          captainId: order.captainId,
          amount,
          source,
          status: CommissionRefundStatus.PENDING,
          dueAt,
        },
      });
    } catch (e) {
      // Atomic safety for concurrent creators: unique(orderId,captainId,source).
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const row = await tx.commissionRefundCase.findUnique({
          where: { orderId_captainId_source: { orderId: order.id, captainId: order.captainId, source } },
        });
        if (row) return row;
      }
      throw e;
    }
  }

  /**
   * Processes due commission refund cases (PENDING, dueAt <= now).
   * Verification by source:
   * - CLIENT_CANCEL / ADMIN_CANCEL: order must still be CANCELLED.
   * - CAPTAIN_RELEASE: order must NOT be currently assigned to the same captain
   *   (captainId null or different) and no prior refund already applied.
   * Claims PENDING→PROCESSING atomically per case; executes refund in a tx.
   * Idempotent via walletTransactionId/unique case; recovers stuck PROCESSING.
   */
  async processDueCommissionRefunds(batchLimit = 50) {
    const now = new Date();

    // Recover stuck PROCESSING cases older than 10 minutes back to PENDING.
    const stuckCutoff = new Date(Date.now() - 10 * 60 * 1000);
    await this.prisma.commissionRefundCase.updateMany({
      where: { status: CommissionRefundStatus.PROCESSING, updatedAt: { lt: stuckCutoff } },
      data: { status: CommissionRefundStatus.PENDING },
    });

    const due = await this.prisma.commissionRefundCase.findMany({
      where: { status: CommissionRefundStatus.PENDING, dueAt: { lte: now } },
      orderBy: { dueAt: 'asc' },
      take: batchLimit,
      select: { id: true },
    });

    let processed = 0;
    let skipped = 0;

    for (const { id } of due) {
      const claimed = await this.prisma.commissionRefundCase.updateMany({
        where: { id, status: CommissionRefundStatus.PENDING },
        data: { status: CommissionRefundStatus.PROCESSING },
      });
      if (!claimed.count) continue;

      const caseRow = await this.prisma.commissionRefundCase.findUnique({
        where: { id },
        include: {
          order: { select: { id: true, status: true, captainId: true, commission: true, reference: true } },
        },
      });
      if (!caseRow) {
        skipped += 1;
        continue;
      }

      const caseOrder = caseRow.order;
      const isRelease = caseRow.source === CommissionRefundSource.CAPTAIN_RELEASE;
      if (!caseOrder) {
        await this.prisma.commissionRefundCase.updateMany({
          where: { id, status: CommissionRefundStatus.PROCESSING },
          data: { status: CommissionRefundStatus.CANCELLED },
        });
        skipped += 1;
        continue;
      }
      if (!isRelease && caseOrder.status !== OrderStatus.CANCELLED) {
        await this.prisma.commissionRefundCase.updateMany({
          where: { id, status: CommissionRefundStatus.PROCESSING },
          data: { status: CommissionRefundStatus.CANCELLED },
        });
        skipped += 1;
        continue;
      }
      if (isRelease && caseOrder.captainId === caseRow.captainId) {
        // Same captain accepted/re-assigned again; do not refund.
        await this.prisma.commissionRefundCase.updateMany({
          where: { id, status: CommissionRefundStatus.PROCESSING },
          data: { status: CommissionRefundStatus.CANCELLED },
        });
        skipped += 1;
        continue;
      }

      try {
        await this.prisma.$transaction(async (tx) => {
          const existing = await tx.commissionRefundCase.findUnique({
            where: { id },
            select: { walletTransactionId: true },
          });
          if (existing?.walletTransactionId) {
            await tx.commissionRefundCase.update({
              where: { id },
              data: { status: CommissionRefundStatus.REFUNDED, processedAt: new Date() },
            });
            return;
          }

          const order = await tx.order.findUnique({ where: { id: caseRow.orderId }, select: { status: true, captainId: true } });
          if (!order) throw new Error('INVALID_STATE');
          if (!isRelease && order.status !== OrderStatus.CANCELLED) {
            throw new Error('INVALID_STATE');
          }
          if (isRelease && order.captainId === caseRow.captainId) {
            throw new Error('INVALID_STATE');
          }

          const amount = new Prisma.Decimal(caseRow.amount);
          const currency = caseRow.currency ?? 'EGP';

          await tx.wallet.update({
            where: { userId: caseRow.captainId },
            data: { balance: { increment: amount } },
          });

          const walletTransaction = await tx.walletTransaction.create({
            data: {
              userId: caseRow.captainId,
              orderId: caseRow.orderId,
              type: WalletTransactionType.COMMISSION_REFUND,
              amount,
              currency,
              note: `Commission refunded automatically for order ${caseOrder.reference}`,
            },
          });

          await tx.commissionRefundCase.update({
            where: { id },
            data: {
              status: CommissionRefundStatus.REFUNDED,
              processedAt: new Date(),
              walletTransactionId: walletTransaction.id,
            },
          });
        });

        processed += 1;

        await this.notify(
          caseRow.captainId,
          'تم استرداد العمولة',
          `تم استرداد عمولة الطلب ${caseOrder.reference} إلى محفظتك.`,
          NotificationType.PAYMENT,
          { orderId: caseRow.orderId, commissionRefundCaseId: id },
        );
      } catch (error) {
        if (error instanceof Error && error.message === 'INVALID_STATE') {
          await this.prisma.commissionRefundCase.updateMany({
            where: { id, status: CommissionRefundStatus.PROCESSING },
            data: { status: CommissionRefundStatus.CANCELLED },
          });
          skipped += 1;
          continue;
        }
        await this.prisma.commissionRefundCase.updateMany({
          where: { id, status: CommissionRefundStatus.PROCESSING },
          data: { status: CommissionRefundStatus.FAILED },
        });
        skipped += 1;
      }
    }

    return { claimed: due.length, processed, skipped };
  }

  async quote(input: QuoteOrderDto) {
    const [pricing, distance] = await Promise.all([
      this.prisma.pricingSettings.upsert({ where: { id: 'default' }, update: {}, create: {} }),
      Promise.resolve(distanceKm(input.pickupLatitude, input.pickupLongitude, input.deliveryLatitude, input.deliveryLongitude)),
    ]);
    const distanceRounded = Math.round(distance * 100) / 100;
    const price = Number(pricing.basePrice) + distanceRounded * Number(pricing.pricePerKm);
    const commission = price * Number(pricing.commissionPercent) / 100;
    return { currency: 'EGP', distanceKm: distanceRounded, price: Number(price.toFixed(2)), commission: Number(commission.toFixed(2)) };
  }

  async create(clientId: string, input: CreateOrderDto) {
    const client = await this.prisma.user.findUnique({ where: { id: clientId }, select: { phone: true } });
    if (!client?.phone?.trim()) {
      throw new ForbiddenException({ code: 'PROFILE_INCOMPLETE', missing: ['phone'] });
    }
    const settings = await this.prisma.pricingSettings.upsert({ where: { id: 'default' }, update: {}, create: {} });
    if (settings.disabledCategories?.includes(input.category)) {
      throw new BadRequestException({ code: 'CATEGORY_DISABLED', message: 'هذه الفئة متوقفة مؤقتًا عن استقبال الطلبات' });
    }
    const budgetCategories: ShipmentCategory[] = [ShipmentCategory.PURCHASES, ShipmentCategory.FOOD];
    if (input.estimatedBudget !== undefined && !budgetCategories.includes(input.category)) {
      throw new BadRequestException('Estimated budget is only available for purchases and food');
    }
    if (isSensitiveCategory(input.category) && !(await this.policies.hasAcknowledgement(
      clientId,
      PolicyAcknowledgementType.SENSITIVE_CATEGORY,
      { orderId: null, category: input.category },
    ))) {
      throw ackRequired(PolicyAcknowledgementType.SENSITIVE_CATEGORY, { category: input.category });
    }
    const quote = await this.quote(input);
    const order = await this.prisma.$transaction(async (tx) => {
      const created = await tx.order.create({
        data: {
          clientId, ...input, description: input.description?.trim() || '', status: OrderStatus.SEARCHING_CAPTAIN,
          distanceKm: quote.distanceKm, price: quote.price, commission: quote.commission,
        },
      });
      await this.orderEvents.record(tx, {
        orderId: created.id,
        fromStatus: null,
        toStatus: OrderStatus.SEARCHING_CAPTAIN,
        actorId: clientId,
        actorRole: EventActor.CLIENT,
        note: 'Order created',
      });
      return created;
    });
    // Both sides get an in-app record: the client sees the created order, and
    // captains see accepted/updated orders through their existing notifications.
    await this.notify(clientId, 'تم إنشاء الطلب', `تم استلام الطلب ${order.reference} وجارٍ البحث عن مندوب.`, NotificationType.ORDER, {
      orderId: order.id,
      screen: 'ORDER_CREATED',
    });
    // Notify eligible captains via FCM (async, non-blocking)
    this.notifyCaptainsForNewOrder({
      id: order.id,
      reference: order.reference,
      pickupLabel: order.pickupLabel,
      deliveryLabel: order.deliveryLabel,
      category: order.category,
      price: Number(order.price),
      distanceKm: Number(order.distanceKm),
      pickupLatitude: order.pickupLatitude,
      pickupLongitude: order.pickupLongitude,
    });
    return order;
  }

  /**
   * After order creation, notify eligible captains via FCM (non-blocking).
   * Runs asynchronously to not delay the client response.
   */
  private notifyCaptainsForNewOrder(order: { id: string; reference: string; pickupLabel: string; deliveryLabel: string; category: ShipmentCategory; price: number; distanceKm: number; pickupLatitude: number; pickupLongitude: number }) {
    // Fire and forget - don't await to avoid delaying the response
    this.fcm.notifyEligibleCaptains(order.id).catch((error) => {
      this.logger.error(`Failed to notify captains for order ${order.id}:`, error);
    });
  }

  /**
   * Orders visible to the signed-in user.
   *
   * Backwards compatible: with neither `limit` nor `cursor` it returns the
   * same plain array as before (newest first, at most 100 rows). With either
   * one it returns `{ items, nextCursor }`, where `nextCursor` is the id to
   * pass as `cursor` for the next page (null on the last page).
   */
  async listForUser(
    user: { id: string; role: UserRole },
    query: ListOrdersQueryDto = {},
  ) {
    const scope: Prisma.OrderWhereInput =
      user.role === UserRole.CLIENT
        ? { clientId: user.id }
        : { captainId: user.id };
    const where: Prisma.OrderWhereInput = {
      ...scope,
      ...(query.status ? { status: query.status } : {}),
    };

    const paginated = query.limit !== undefined || query.cursor !== undefined;
    if (!paginated) {
      return this.prisma.order.findMany({
        where,
        select: ORDER_LIST_SELECT,
        orderBy: { createdAt: 'desc' },
        take: 100,
      });
    }

    const limit = query.limit ?? 20;
    if (query.cursor) {
      // Anchor the keyset on the cursor row, scoped to this user so a cursor
      // from another account cannot be used to probe their timestamps.
      const anchor = await this.prisma.order.findFirst({
        where: { ...where, id: query.cursor },
        select: { createdAt: true },
      });
      if (!anchor) return { items: [], nextCursor: null };
      where.AND = [
        {
          OR: [
            { createdAt: { lt: anchor.createdAt } },
            { createdAt: anchor.createdAt, id: { lt: query.cursor } },
          ],
        },
      ];
    }

    const rows = await this.prisma.order.findMany({
      where,
      select: ORDER_LIST_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    return {
      items,
      nextCursor: hasMore ? items[items.length - 1].id : null,
    };
  }

  async getForUser(id: string, user: { id: string; role: UserRole }) {
    const order = await this.prisma.order.findUnique({
      where: { id },
      include: {
        client: { select: { id: true, name: true, phone: true } },
        captain: {
          select: {
            id: true,
            name: true,
            phone: true,
            captain: {
              select: {
                rating: true,
                vehicleType: true,
                vehicleMake: true,
                vehicleModel: true,
                profilePhotoDocument: true,
              },
            },
          },
        },
      },
    });
    if (!order) throw new NotFoundException('Order not found');
    // Admins do not use these client/captain routes: every admin read goes
    // through /admin/orders/* so the section guard (OPERATIONS) applies.
    if (order.clientId !== user.id && order.captainId !== user.id) {
      throw new ForbiddenException();
    }
    const { captain, ...rest } = order;
    const profile = captain?.captain;
    // The client only needs the captain's number while the trip is still
    // actionable. The assigned captain always sees it.
    const canSharePhone =
      order.captainId === user.id ||
      CAPTAIN_CONTACT_STATUSES.includes(order.status);
    const publicApiUrl = resolvePublicApiUrl();
    const photoPath = profile?.profilePhotoDocument &&
      profile.profilePhotoDocument !== 'PENDING_UPLOAD'
      ? `/orders/${order.id}/captain/photo`
      : null;
    // Public card for the order owner: only after acceptance, and never the
    // raw User/CaptainProfile rows (they carry documents and password hashes).
    const publicCaptain = captain && order.captainId
      ? {
          id: captain.id,
          name: captain.name,
          phone: canSharePhone ? captain.phone : null,
          rating: profile?.rating ?? 0,
          vehicleType: profile?.vehicleType ?? null,
          vehicleMake: profile?.vehicleMake ?? null,
          vehicleModel: profile?.vehicleModel ?? null,
          profilePhotoUrl: photoPath
            ? publicApiUrl
              ? `${publicApiUrl}${photoPath}`
              : photoPath
            : null,
        }
      : null;
    return { ...rest, captain: publicCaptain };
  }

  /** Captain heartbeat for one active trip. Coordinates live on the profile. */
  async updateTripLocation(orderId: string, captainId: string, latitude: number, longitude: number) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw new NotFoundException('Order not found');
    if (order.captainId !== captainId) throw new ForbiddenException();
    if (!ACTIVE_TRIP_STATUSES.includes(order.status)) {
      throw new UnprocessableEntityException('Location is tracked only during an active trip');
    }
    await this.prisma.captainProfile.update({
      where: { userId: captainId },
      data: { lastLat: latitude, lastLng: longitude, lastSeenAt: new Date() },
    });
    try {
      await this.redis.updateCaptainLocation(captainId, latitude, longitude);
    } catch {
      // Redis is a best-effort geo index; PostgreSQL is authoritative.
    }
    return { updated: true };
  }

  /** Live captain marker for the client's tracking map. */
  async tripLocationForUser(orderId: string, user: { id: string; role: UserRole }) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw new NotFoundException('Order not found');
    if (order.clientId !== user.id && order.captainId !== user.id) {
      throw new ForbiddenException();
    }
    if (!order.captainId) return { latitude: null, longitude: null, seenAt: null };
    const profile = await this.prisma.captainProfile.findUnique({
      where: { userId: order.captainId },
      select: { lastLat: true, lastLng: true, lastSeenAt: true },
    });
    return {
      latitude: profile?.lastLat ?? null,
      longitude: profile?.lastLng ?? null,
      seenAt: profile?.lastSeenAt ?? null,
    };
  }

  /** Ratings use 1-5 stars. `score` is a temporary deprecated alias. */
  private resolveStars(input: RateOrderDto): number {
    let stars = input.stars;
    if (stars === undefined && input.score !== undefined) {
      ratingLogger.warn('`score` is deprecated on POST /orders/:id/rating; send `stars` (1-5) instead.');
      stars = input.score;
    }
    if (stars === undefined) throw new BadRequestException('`stars` is required (1-5)');
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
      throw new BadRequestException('`stars` must be an integer between 1 and 5');
    }
    if (input.comment && input.comment.trim().length > 500) {
      throw new BadRequestException('`comment` must be at most 500 characters');
    }
    return stars;
  }

  /** One rating per party. The ratee is always derived from the order. */
  async rateOrder(
    orderId: string,
    user: { id: string; role: UserRole },
    input: RateOrderDto,
  ) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw new NotFoundException('Order not found');

    const isClient = order.clientId === user.id;
    const isCaptain = !!order.captainId && order.captainId === user.id;
    if (!isClient && !isCaptain) throw new ForbiddenException();

    if (order.status === OrderStatus.CANCELLED) {
      throw new UnprocessableEntityException('Cancelled orders cannot be rated');
    }
    if (order.status !== OrderStatus.DELIVERED && order.status !== OrderStatus.COMPLETED) {
      throw new UnprocessableEntityException('Only delivered or completed orders can be rated');
    }

    // The server derives the ratee; a body-supplied rateeId is ignored (and
    // rejected by the DTO whitelist before it ever reaches this method).
    const rateeId = isClient ? order.captainId : order.clientId;
    if (!rateeId) throw new UnprocessableEntityException('This order has no counterpart to rate');

    const stars = this.resolveStars(input);
    const existing = await this.prisma.orderRating.findUnique({
      where: { orderId_raterId: { orderId, raterId: user.id } },
    });
    if (existing) throw new ConflictException('You have already rated this order');

    try {
      return await this.prisma.$transaction(async (tx) => {
        const rating = await tx.orderRating.create({
          data: {
            orderId,
            raterId: user.id,
            rateeId,
            stars,
            comment: input.comment?.trim() || null,
          },
        });
        if (rateeId === order.captainId) {
          // Recompute from ALL of this captain's ratings inside the same
          // transaction; never a running/cumulative average.
          const aggregate = await tx.orderRating.aggregate({
            where: { rateeId },
            _avg: { stars: true },
          });
          await tx.captainProfile.updateMany({
            where: { userId: rateeId },
            data: { rating: round2(aggregate._avg.stars ?? 0) },
          });
        }
        return rating;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('You have already rated this order');
      }
      throw error;
    }
  }

  async ratingForUser(orderId: string, user: { id: string; role: UserRole }) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw new NotFoundException('Order not found');
    if (order.clientId !== user.id && order.captainId !== user.id) {
      throw new ForbiddenException();
    }
    const rating = await this.prisma.orderRating.findFirst({
      where: { orderId, raterId: user.id },
      orderBy: { createdAt: 'desc' },
    });
    if (!rating) return null;
    return {
      id: rating.id,
      orderId: rating.orderId,
      raterId: rating.raterId,
      rateeId: rating.rateeId,
      stars: rating.stars,
      // TODO(mobile phase C): read `stars`; `score` is a temporary alias.
      score: rating.stars,
      comment: rating.comment,
      createdAt: rating.createdAt,
    };
  }

  /**
   * inDrive-style feed: the captain's own coordinates decide what is shown.
   * The server keeps the location heartbeat (lastLat/lastLng/lastSeenAt), so
   * the radius filter never trusts a client-supplied radius. Orders already
   * skipped by this captain and stale searches are excluded.
   */
  async available(userId: string, latitude: number, longitude: number) {
    const captain = await this.prisma.captainProfile.findUnique({ where: { userId } });
    if (!captain || captain.status !== CaptainStatus.ACTIVE) {
      throw new ForbiddenException('Captain account is not approved');
    }
    await this.prisma.captainProfile.update({
      where: { userId },
      data: { lastLat: latitude, lastLng: longitude, lastSeenAt: new Date() },
    });
    try {
      await this.redis.updateCaptainLocation(userId, latitude, longitude);
    } catch {
      // The Redis geo index is a best-effort cache; PostgreSQL stays authoritative.
    }
    if (!captain.isOnline) return [];

    const settings = await this.prisma.pricingSettings.upsert({ where: { id: 'default' }, update: {}, create: {} });
    const wallet = await this.prisma.wallet.findUnique({
      where: { userId },
      select: { balance: true },
    });
    if (Number(wallet?.balance ?? 0) < Number(settings.minimumWalletBalance)) return [];
    const now = new Date();
    const promoGrant = await this.prisma.welcomeBonusGrant.findUnique({
      where: { captainId: userId },
      select: { id: true, promoEndsAt: true, promoCommissionPercent: true },
    });
    const promoActive = isPromoActive(promoGrant, now);
    const promoPercent = effectiveCommissionPercent(
      Number(settings.commissionPercent),
      promoGrant,
      now,
    );
    const minRadius = Number(settings.minRadiusKm ?? DEFAULT_MIN_RADIUS_KM);
    const maxRadius = Number(settings.maxRadiusKm ?? DEFAULT_MAX_RADIUS_KM);
    const ownRadius = Number(captain.serviceRadiusKm) || maxRadius;
    const radiusKm = Math.max(minRadius, Math.min(ownRadius, maxRadius));

    const notExpiredSince = new Date(Date.now() - ORDER_SEARCH_EXPIRY_MINUTES * 60_000);
    const orders = await this.prisma.order.findMany({
      where: {
        status: { in: [OrderStatus.PENDING, OrderStatus.SEARCHING_CAPTAIN] },
        captainId: null,
        createdAt: { gte: notExpiredSince },
        skips: { none: { captainId: userId } },
      },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });
    return orders
      .map((order) => ({
        ...order,
        // The captain sees the promo commission before accepting, matching
        // what accept() will actually reserve.
        ...(promoActive
          ? { commission: commissionForPrice(Number(order.price), promoPercent) }
          : {}),
        distanceToPickupKm: round2(distanceKm(latitude, longitude, order.pickupLatitude, order.pickupLongitude)),
      }))
      .filter((order) => order.distanceToPickupKm <= radiusKm);
  }

  /**
   * Skip hides an order from this captain's feed permanently. Idempotent:
   * skipping twice is a no-op. Orders that are already taken or gone 409.
   */
  async skip(orderId: string, captainId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true, captainId: true, status: true },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (
      order.captainId ||
      (order.status !== OrderStatus.PENDING && order.status !== OrderStatus.SEARCHING_CAPTAIN)
    ) {
      throw new ConflictException('Order is no longer available');
    }
    await this.prisma.orderSkip.upsert({
      where: { orderId_captainId: { orderId, captainId } },
      update: {},
      create: { orderId, captainId },
    });
    return { skipped: true };
  }

  /**
   * Server-side expiry: unassigned searches older than the window are
   * cancelled with a SYSTEM audit event and a client notification. The
   * status-guarded updateMany makes concurrent cycles harmless.
   */
  async expireStaleSearches(limit = 50) {
    const cutoff = new Date(Date.now() - ORDER_SEARCH_EXPIRY_MINUTES * 60_000);
    const stale = await this.prisma.order.findMany({
      where: {
        status: { in: [OrderStatus.PENDING, OrderStatus.SEARCHING_CAPTAIN] },
        captainId: null,
        createdAt: { lt: cutoff },
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
      select: { id: true, reference: true, clientId: true, status: true },
    });
    let expired = 0;
    for (const order of stale) {
      const cancelled = await this.prisma.$transaction(async (tx) => {
        const moved = await tx.order.updateMany({
          where: {
            id: order.id,
            captainId: null,
            status: { in: [OrderStatus.PENDING, OrderStatus.SEARCHING_CAPTAIN] },
          },
          data: { status: OrderStatus.CANCELLED },
        });
        if (!moved.count) return false;
        await this.orderEvents.record(tx, {
          orderId: order.id,
          fromStatus: order.status,
          toStatus: OrderStatus.CANCELLED,
          actorId: null,
          actorRole: EventActor.SYSTEM,
          note: 'Expired: no captain accepted within the search window',
        });
        return true;
      });
      if (!cancelled) continue;
      expired += 1;
      await this.notifyClient(order, 'لم نجد مندوبًا للطلب', `انتهت مدة البحث عن مندوب للطلب ${order.reference} وتم إلغاؤه. يمكنك إنشاء طلب جديد.`);
    }
    return { checked: stale.length, expired };
  }


  async accept(orderId: string, captainId: string) {
    const order = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId } });
      const captain = await tx.captainProfile.findUnique({ where: { userId: captainId } });
      const pricing = await tx.pricingSettings.upsert({ where: { id: 'default' }, update: {}, create: {} });
      if (!order || !captain) throw new NotFoundException('Order or captain not found');
      const captainUser = await tx.user.findUnique({ where: { id: captainId }, select: { phone: true } });
      if (!captainUser?.phone?.trim()) {
        throw new ForbiddenException({ code: 'PROFILE_INCOMPLETE', missing: ['phone'] });
      }
      if (captain.status !== 'ACTIVE') throw new ForbiddenException('Captain account is not approved');
      if ((order.status !== OrderStatus.PENDING && order.status !== OrderStatus.SEARCHING_CAPTAIN) || order.captainId) {
        throw new ConflictException('Order is no longer available');
      }
      if (!(await this.policies.hasAcknowledgement(captainId, PolicyAcknowledgementType.TERMS_CAPTAIN, { orderId: null, category: null }))) {
        throw ackRequired(PolicyAcknowledgementType.TERMS_CAPTAIN);
      }
      if (isSensitiveCategory(order.category) && !(await this.policies.hasAcknowledgement(
        captainId,
        PolicyAcknowledgementType.SENSITIVE_CATEGORY,
        { orderId, category: order.category },
      ))) {
        throw ackRequired(PolicyAcknowledgementType.SENSITIVE_CATEGORY, { orderId, category: order.category });
      }
      const now = new Date();
      const promoGrant = await tx.welcomeBonusGrant.findUnique({
        where: { captainId },
        select: { id: true, promoEndsAt: true, promoCommissionPercent: true },
      });
      const promoActive = isPromoActive(promoGrant, now);
      const appliedPercent = effectiveCommissionPercent(
        Number(pricing.commissionPercent),
        promoGrant,
        now,
      );
      const commission = new Prisma.Decimal(
        commissionForPrice(Number(order.price), appliedPercent),
      );
      const required = Math.max(Number(commission), Number(pricing.minimumWalletBalance));
      // A zero-cost order must not require a Wallet row or attempt a zero debit.
      if (required > 0) {
        const debit = await tx.wallet.updateMany({
          where: { userId: captainId, balance: { gte: new Prisma.Decimal(required) } },
          data: { balance: { decrement: commission } },
        });
        if (!debit.count) throw new UnprocessableEntityException('Insufficient wallet balance to accept this order');
      }
      const assigned = await tx.order.updateMany({
        where: { id: orderId, captainId: null, status: { in: [OrderStatus.PENDING, OrderStatus.SEARCHING_CAPTAIN] } },
        data: {
          captainId,
          status: OrderStatus.ACCEPTED,
          acceptedAt: now,
          commission,
          commissionPercentApplied: new Prisma.Decimal(appliedPercent),
          welcomeOfferGrantId: promoActive ? promoGrant?.id ?? null : null,
        },
      });
      if (!assigned.count) throw new ConflictException('Order was accepted by another captain');
      await tx.orderSkip.deleteMany({ where: { orderId } });
      if (required > 0) {
        await tx.walletTransaction.create({
          data: { userId: captainId, orderId, type: WalletTransactionType.ORDER_COMMISSION, amount: commission.negated(), note: 'Order commission reserved at acceptance' },
        });
      }
      const updated = await tx.order.findUnique({ where: { id: orderId } });
      await this.orderEvents.record(tx, {
        orderId,
        fromStatus: order.status,
        toStatus: OrderStatus.ACCEPTED,
        actorId: captainId,
        actorRole: EventActor.CAPTAIN,
        note: 'Captain accepted the order',
      });
      return updated;
    });
    // If another captain already won, send them a cancel alert
    if (order?.captainId && order.captainId !== captainId) {
      await this.fcm.cancelTripAlert(order.id).catch(() => {
        // Best-effort notification; don't break the flow
      });
    }
    if (order) {
      await this.notifyClient(order, 'تم قبول طلبك', `قبل المندوب الطلب ${order.reference} وهو في الطريق إلى موقع الاستلام.`);
      await this.notify(captainId, 'تم قبول الطلب', `قبلت الطلب ${order.reference}. ابدأ التنقل إلى موقع الاستلام.`, NotificationType.ORDER, {
        orderId: order.id,
        screen: 'ORDER_ACCEPTED',
      });
      // Create chat room for this order
      await this.chat.createChatForOrder(order.id);
    }
    return order;
  }

  async transition(orderId: string, captainId: string, next: OrderStatus) {
    const updated = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order) throw new NotFoundException('Order not found');
      if (order.captainId !== captainId) throw new ForbiddenException();
      this.assertAllowedTransition(order.status, next);
      // Pickup requires the invoice photo only for invoice-required
      // categories; the remaining categories may confirm pickup through this
      // plain PATCH. Delivery always goes through the proof endpoint so the
      // trip keeps an explicit delivery record (the photo itself is optional).
      const pickupNeedsInvoice =
        order.status === OrderStatus.ARRIVED_AT_PICKUP &&
        next === OrderStatus.PICKED_UP &&
        requiresInvoicePhoto(order.category);
      if (pickupNeedsInvoice) {
        throw new UnprocessableEntityException(
          'صورة الفاتورة مطلوبة. استخدم POST /orders/:id/proof/pickup.',
        );
      }
      if (order.status === OrderStatus.ON_THE_WAY && next === OrderStatus.DELIVERED) {
        throw new UnprocessableEntityException(
          'Delivery confirmations use POST /orders/:id/proof/delivery.',
        );
      }
      const moved = await tx.order.update({
        where: { id: orderId },
        data: { status: next, ...(next === OrderStatus.DELIVERED ? { deliveredAt: new Date() } : {}) },
      });
      await this.orderEvents.record(tx, {
        orderId,
        fromStatus: order.status,
        toStatus: next,
        actorId: captainId,
        actorRole: EventActor.CAPTAIN,
        note: 'Captain updated the trip status',
      });
      return moved;
    });
    await this.notifyClient(updated, 'تحديث الطلب', `الطلب ${updated.reference}: ${arabicTripUpdate(next)}.`);
    return updated;
  }

  /** Single source of truth for the captain trip state machine, reused by proof submission. */
  private assertAllowedTransition(from: OrderStatus, next: OrderStatus) {
    const allowed: Partial<Record<OrderStatus, OrderStatus[]>> = {
      [OrderStatus.ACCEPTED]: [OrderStatus.ARRIVED_AT_PICKUP],
      [OrderStatus.ARRIVED_AT_PICKUP]: [OrderStatus.PICKED_UP],
      [OrderStatus.PICKED_UP]: [OrderStatus.ON_THE_WAY],
      [OrderStatus.ON_THE_WAY]: [OrderStatus.DELIVERED],
    };
    if (!allowed[from]?.includes(next)) {
      throw new UnprocessableEntityException(`Cannot move order from ${from} to ${next}`);
    }
  }

  /**
   * Validates and uploads one order photo. The key is generated before the
   * request, so a failed upload can never leave a partially written object and
   * `upsert:false` means it can never overwrite another photo.
   */
  private async storeProofPhoto(
    orderId: string,
    kind: 'pickup' | 'delivery' | 'invoice',
    photo: ProofPhotoInput,
  ): Promise<string> {
    const { extension, mimeType } = validateProofPhoto(photo);
    const key = buildOrderProofKey(orderId, kind, extension);
    await this.proofStorage.put(key, photo.buffer, mimeType);
    return key;
  }

  /** Best-effort compensation: never turns a primary failure into a storage 503. */
  private async deleteProofPhotoQuietly(key: string) {
    try {
      await this.proofStorage.delete(key);
    } catch {
      this.logger.warn('Order proof cleanup failed');
    }
  }

  /**
   * Proof submission shares the transition state machine: the proof row, the
   * status move, and the audit event are created in one transaction.
   * The photo is uploaded before the row is written; when the transaction
   * fails the uploaded object is deleted so no orphan is left behind.
   */
  private submitProof(
    orderId: string,
    captainId: string,
    type: ProofType,
    next: OrderStatus,
    eventNote: string,
    photo?: ProofPhotoInput,
    note?: string,
  ) {
    let uploadedKey: string | null = null;
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order) throw new NotFoundException('Order not found');
      if (order.captainId !== captainId) throw new ForbiddenException();
      this.assertAllowedTransition(order.status, next);
      const existing = await tx.orderProof.findFirst({ where: { orderId, type } });
      if (existing) {
        throw new ConflictException(`${type === ProofType.PICKUP ? 'Pickup' : 'Delivery'} proof already submitted`);
      }
      // Pickup proof needs a real photo only for invoice-required categories,
      // where the photo is the purchase invoice; delivery proof never requires
      // one, and other categories may confirm pickup without a photo. When a
      // photo is supplied (including from 1.0.5 clients) it is still validated
      // before any storage call.
      const photoRequired =
        type === ProofType.PICKUP && requiresInvoicePhoto(order.category);
      if (photoRequired && !photo) {
        throw new BadRequestException('صورة الفاتورة مطلوبة');
      }
      if (photo) {
        uploadedKey = await this.storeProofPhoto(
          orderId,
          type === ProofType.PICKUP ? 'pickup' : 'delivery',
          photo,
        );
      }
      await tx.orderProof.create({
        data: { orderId, type, photoPath: uploadedKey, capturedById: captainId, note: note || undefined },
      });
      const updated = await tx.order.update({
        where: { id: orderId },
        data: { status: next, ...(next === OrderStatus.DELIVERED ? { deliveredAt: new Date() } : {}) },
      });
      await this.orderEvents.record(tx, {
        orderId,
        fromStatus: order.status,
        toStatus: next,
        actorId: captainId,
        actorRole: EventActor.CAPTAIN,
        note: eventNote,
      });
      return updated;
    }).catch(async (error) => {
      if (uploadedKey) await this.deleteProofPhotoQuietly(uploadedKey);
      throw error;
    });
  }

  async submitPickupProof(orderId: string, captainId: string, photo?: ProofPhotoInput, note?: string) {
    const updated = await this.submitProof(
      orderId, captainId, ProofType.PICKUP, OrderStatus.PICKED_UP, 'Pickup proof submitted', photo, note,
    );
    await this.notifyClient(updated, 'تم استلام الشحنة', `استلم المندوب شحنة الطلب ${updated.reference} وهي في الطريق إليك.`);
    return updated;
  }

  async submitDeliveryProof(orderId: string, captainId: string, photo?: ProofPhotoInput, note?: string) {
    // The photo is optional on delivery: a missing photo still records the
    // DELIVERY proof row and performs the same ON_THE_WAY -> DELIVERED move.
    // Commission settlement is intentionally untouched here: like a plain
    // transition to DELIVERED, no wallet movement happens; finalization still
    // occurs at client completion with the existing logic.
    const updated = await this.submitProof(
      orderId, captainId, ProofType.DELIVERY, OrderStatus.DELIVERED, 'Delivery proof submitted', photo, note,
    );
    await this.notifyClient(updated, 'تم تسليم الشحنة', `تم تسليم الطلب ${updated.reference}. يرجى تأكيد الاستلام.`);
    return updated;
  }

  async submitInvoice(orderId: string, captainId: string, input: SubmitInvoiceDto, photo?: ProofPhotoInput) {
    if (!photo) throw new BadRequestException('Invoice photo is required');
    if (!Number.isFinite(input.amount) || input.amount <= 0) throw new BadRequestException('Invoice amount must be greater than zero');
    let uploadedKey: string | null = null;
    let invoice: Awaited<ReturnType<PrismaService['purchaseInvoice']['create']>>;
    try {
      invoice = await this.prisma.$transaction(async (tx) => {
        const order = await tx.order.findUnique({ where: { id: orderId } });
        if (!order) throw new NotFoundException('Order not found');
        if (order.captainId !== captainId) throw new ForbiddenException();
        if (!requiresInvoicePhoto(order.category)) {
          throw new UnprocessableEntityException('Invoices are only available for purchases and food orders');
        }
        if (order.status !== OrderStatus.PICKED_UP && order.status !== OrderStatus.ON_THE_WAY) {
          throw new UnprocessableEntityException('Invoice can only be submitted after pickup and before delivery');
        }
        const existing = await tx.purchaseInvoice.findUnique({ where: { orderId } });
        if (existing) throw new ConflictException('Invoice already submitted');
        if (order.estimatedBudget && new Prisma.Decimal(input.amount).greaterThan(order.estimatedBudget)) {
          throw new BadRequestException({ code: 'BUDGET_EXCEEDED', message: 'Invoice amount exceeds the estimated budget' });
        }
        if (!(await this.policies.hasAcknowledgement(captainId, PolicyAcknowledgementType.PURCHASE_INVOICE, { orderId }))) {
          throw ackRequired(PolicyAcknowledgementType.PURCHASE_INVOICE, { orderId });
        }
        uploadedKey = await this.storeProofPhoto(orderId, 'invoice', photo);
        const created = await tx.purchaseInvoice.create({
          data: {
            orderId,
            capturedById: captainId,
            amount: new Prisma.Decimal(input.amount),
            photoPath: uploadedKey,
            note: input.note,
          },
        });
        await this.orderEvents.record(tx, {
          orderId,
          fromStatus: order.status,
          toStatus: order.status,
          actorId: captainId,
          actorRole: EventActor.CAPTAIN,
          note: 'Purchase invoice submitted',
        });
        return created;
      });
    } catch (error) {
      if (uploadedKey) await this.deleteProofPhotoQuietly(uploadedKey);
      throw error;
    }
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, select: { clientId: true } });
    if (order) await this.notify(order.clientId, 'فاتورة مشتريات جديدة', 'أرسل المندوب فاتورة لمراجعتها.', NotificationType.ORDER, { orderId });
    return this.sanitizeInvoice(invoice);
  }

  async respondToInvoice(orderId: string, clientId: string, input: RespondInvoiceDto) {
    if (input.action === PurchaseInvoiceStatus.DISPUTED && !input.reason?.trim()) {
      throw new BadRequestException('A reason is required to dispute an invoice');
    }
    const invoice = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order) throw new NotFoundException('Order not found');
      if (order.clientId !== clientId) throw new ForbiddenException();
      const current = await tx.purchaseInvoice.findUnique({ where: { orderId } });
      if (!current) throw new NotFoundException('Invoice not found');
      if (current.status !== PurchaseInvoiceStatus.SUBMITTED || current.clientRespondedAt) {
        throw new ConflictException('Invoice has already received a client response');
      }
      const changed = await tx.purchaseInvoice.updateMany({
        where: { id: current.id, status: PurchaseInvoiceStatus.SUBMITTED, clientRespondedAt: null },
        data: {
          status: input.action,
          clientRespondedAt: new Date(),
          clientResponseReason: input.action === PurchaseInvoiceStatus.DISPUTED ? input.reason!.trim() : null,
        },
      });
      if (!changed.count) throw new ConflictException('Invoice has already received a client response');
      const updated = await tx.purchaseInvoice.findUnique({ where: { orderId } });
      await this.orderEvents.record(tx, {
        orderId,
        fromStatus: order.status,
        toStatus: order.status,
        actorId: clientId,
        actorRole: EventActor.CLIENT,
        note: input.action === PurchaseInvoiceStatus.CONFIRMED ? 'Client confirmed purchase invoice' : 'Client disputed purchase invoice',
      });
      return updated!;
    });
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, select: { captainId: true } });
    if (order?.captainId) {
      await this.notify(order.captainId, 'رد العميل على الفاتورة', 'راجع رد العميل على فاتورة الطلب.', NotificationType.ORDER, { orderId });
    }
    return this.sanitizeInvoice(invoice);
  }

  async invoiceForUser(orderId: string, user: { id: string; role: UserRole }) {
    await this.getForUser(orderId, user);
    const invoice = await this.prisma.purchaseInvoice.findUnique({ where: { orderId } });
    if (!invoice) throw new NotFoundException('Invoice not found');
    return this.sanitizeInvoice(invoice);
  }

  async invoicePhotoForUser(orderId: string, user: { id: string; role: UserRole }) {
    await this.getForUser(orderId, user);
    const invoice = await this.prisma.purchaseInvoice.findUnique({ where: { orderId }, select: { photoPath: true } });
    const key = normalizeOrderProofKey(invoice?.photoPath);
    if (!isOrderProofKeyForOrder(key, orderId, 'invoice')) {
      throw new NotFoundException(PROOF_FILE_UNAVAILABLE_MESSAGE);
    }
    const object = await this.proofStorage.get(key);
    if (!object) throw new NotFoundException(PROOF_FILE_UNAVAILABLE_MESSAGE);
    return { ...object, key, contentType: proofContentTypeFromKey(key) };
  }

  private sanitizeInvoice<T extends { photoPath: string }>(invoice: T) {
    const { photoPath, ...visible } = invoice;
    return { ...visible, hasPhoto: !!photoPath };
  }

  async complete(orderId: string, clientId: string) {
    const order = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.order.updateMany({
        where: { id: orderId, clientId, status: OrderStatus.DELIVERED },
        data: { status: OrderStatus.COMPLETED, completedAt: new Date() },
      });
      if (!changed.count) throw new UnprocessableEntityException('Only the client can complete a delivered order');
      const completed = await tx.order.findUnique({ where: { id: orderId } });
      // The commission reserved at acceptance is now final: no wallet movement,
      // the held amount becomes company revenue. Count the trip for the captain.
      if (completed?.captainId) {
        const updatedCaptain = await tx.captainProfile.update({
          where: { userId: completed.captainId },
          data: { totalTrips: { increment: 1 } },
        });
        // Referral qualification runs in the same transaction as the trip count
        // so a completed order and any referral reward commit together.
        if (this.referrals) {
          await this.referrals.qualify(tx, {
            referredCaptainId: completed.captainId,
            totalTrips: updatedCaptain?.totalTrips ?? 0,
          });
        }
      }
      await this.orderEvents.record(tx, {
        orderId,
        fromStatus: OrderStatus.DELIVERED,
        toStatus: OrderStatus.COMPLETED,
        actorId: clientId,
        actorRole: EventActor.CLIENT,
        note: 'Client confirmed delivery',
      });
      return completed;
    });
    if (order?.captainId) {
      await this.notify(
        order.captainId,
        'Delivery completed',
        `Order ${order.reference} was completed. Thank you!`,
        NotificationType.ORDER,
        { orderId: order.id },
      );
      // Close chat room
      await this.chat.closeChatForOrder(order.id, 'COMPLETED');
    }
    return order;
  }

  /**
   * Idempotent safety net: a delivered order the client never confirms is
   * completed after ORDER_AUTO_COMPLETE_MINUTES (default 120). The
   * status-guarded updateMany means a concurrent client confirmation can win
   * without double-counting the trip or writing a second event.
   */
  async autoCompleteDeliveredOrders(limit = 50) {
    const minutes = resolveOrderAutoCompleteMinutes();
    const cutoff = new Date(Date.now() - minutes * 60_000);
    const due = await this.prisma.order.findMany({
      where: {
        status: OrderStatus.DELIVERED,
        OR: [
          { deliveredAt: { lt: cutoff } },
          { deliveredAt: null, updatedAt: { lt: cutoff } },
        ],
      },
      select: { id: true },
      orderBy: { deliveredAt: 'asc' },
      take: limit,
    });

    let completed = 0;
    for (const { id } of due) {
      const order = await this.prisma.$transaction(async (tx) => {
        const changed = await tx.order.updateMany({
          where: {
            id,
            status: OrderStatus.DELIVERED,
            OR: [
              { deliveredAt: { lt: cutoff } },
              { deliveredAt: null, updatedAt: { lt: cutoff } },
            ],
          },
          data: { status: OrderStatus.COMPLETED, completedAt: new Date() },
        });
        if (!changed.count) return null;
        const completedOrder = await tx.order.findUnique({ where: { id } });
        // Same accounting as a client confirmation: no wallet movement, the
        // held commission stays with the company, and the trip is counted.
        if (completedOrder?.captainId) {
          const updatedCaptain = await tx.captainProfile.update({
            where: { userId: completedOrder.captainId },
            data: { totalTrips: { increment: 1 } },
          });
          if (this.referrals) {
            await this.referrals.qualify(tx, {
              referredCaptainId: completedOrder.captainId,
              totalTrips: updatedCaptain?.totalTrips ?? 0,
            });
          }
        }
        await this.orderEvents.record(tx, {
          orderId: id,
          fromStatus: OrderStatus.DELIVERED,
          toStatus: OrderStatus.COMPLETED,
          actorId: null,
          actorRole: EventActor.SYSTEM,
          note: 'Auto-completed after the delivery confirmation window',
        });
        return completedOrder;
      });
      if (!order) continue;
      completed += 1;
      // The client did not confirm, so they receive the same closing notice
      // in-app and as a push (both best-effort).
      const clientTitle = 'تم إغلاق رحلتك تلقائيًا';
      const clientBody = `تم إغلاق الطلب ${order.reference} تلقائيًا بعد انتهاء مهلة تأكيد الاستلام.`;
      await this.notify(
        order.clientId,
        clientTitle,
        clientBody,
        NotificationType.ORDER,
        { orderId: order.id },
      );
      await this.fcm.notifyUser(order.clientId, clientTitle, clientBody, {
        type: 'order_completed',
        orderId: order.id,
      });
      if (order.captainId) {
        await this.notify(
          order.captainId,
          'Delivery completed',
          `Order ${order.reference} was completed. Thank you!`,
          NotificationType.ORDER,
          { orderId: order.id },
        );
        try {
          await this.chat.closeChatForOrder(order.id, 'COMPLETED');
        } catch {
          // Chat is best-effort; the order state is already authoritative.
        }
      }
    }
    return { checked: due.length, completed };
  }

  /**
   * Client cancellation rules:
   * - Unassigned PENDING/SEARCHING_CAPTAIN -> CANCELLED, no money movement.
   * - Assigned but not yet picked up (ACCEPTED/ARRIVED_AT_PICKUP) -> CANCELLED
   *   + a delayed CommissionRefundCase is created (source CLIENT_CANCEL); the
   *   wallet refund happens later through the scheduler.
   * - PICKED_UP or later -> too late; only an admin can intervene.
   */
  async cancel(orderId: string, clientId: string) {
    const order = await this.prisma.$transaction(async (tx) => {
      const current = await tx.order.findUnique({ where: { id: orderId } });
      if (!current || current.clientId !== clientId) {
        throw new UnprocessableEntityException('This order can no longer be cancelled');
      }
      if (!current.captainId && (current.status === OrderStatus.PENDING || current.status === OrderStatus.SEARCHING_CAPTAIN)) {
        const cancelled = await tx.order.update({ where: { id: orderId }, data: { status: OrderStatus.CANCELLED } });
        await this.orderEvents.record(tx, {
          orderId,
          fromStatus: current.status,
          toStatus: OrderStatus.CANCELLED,
          actorId: clientId,
          actorRole: EventActor.CLIENT,
          note: 'Cancelled by client',
        });
        return cancelled;
      }
      if (current.captainId && (current.status === OrderStatus.ACCEPTED || current.status === OrderStatus.ARRIVED_AT_PICKUP)) {
        const cancelled = await tx.order.update({ where: { id: orderId }, data: { status: OrderStatus.CANCELLED } });
        // Create a delayed commission refund case instead of immediate refund.
        const pricing = await tx.pricingSettings.upsert({ where: { id: 'default' }, update: {}, create: {} });
        const delayHours = Number(pricing.commissionRefundDelayHours ?? 24);
        await this.createCommissionRefundCase(tx, current, CommissionRefundSource.CLIENT_CANCEL, delayHours);
        await this.orderEvents.record(tx, {
          orderId,
          fromStatus: current.status,
          toStatus: OrderStatus.CANCELLED,
          actorId: clientId,
          actorRole: EventActor.CLIENT,
          note: 'Cancelled by client',
        });
        return cancelled;
      }
      throw new UnprocessableEntityException('This order can no longer be cancelled');
    });
    // Send FCM cancel alert to stop any ongoing notifications
    if (order?.captainId) {
      await this.fcm.cancelTripAlert(order.id).catch(() => {
        // Best-effort; don't break the flow
      });
    }
    if (order?.captainId) {
      // Notify captain with scheduled refund time.
      const pricing = await this.prisma.pricingSettings.upsert({ where: { id: 'default' }, update: {}, create: {} });
      const delayHours = Number(pricing.commissionRefundDelayHours ?? 24);
      const dueAt = new Date(Date.now() + delayHours * 60 * 60 * 1000);
      const dueText = delayHours > 0
        ? `سيتم استرداد العمولة في ${dueAt.toLocaleString('ar-EG')}.`
        : 'تم استرداد العمولة المحجوزة فورًا.';
      await this.notify(
        order.captainId,
        'تم جدولة استرداد العمولة',
        `تم إلغاء الطلب ${order.reference} من العميل. ${dueText}`,
        NotificationType.ORDER,
        { orderId: order.id, dueAt: dueAt.toISOString() },
      );
      // Close chat room
      await this.chat.closeChatForOrder(order.id, 'CANCELLED');
    }
    return order;
  }

  /**
   * Captain release rules: the assigned captain may return an order to the
   * pool before pickup (ACCEPTED/ARRIVED_AT_PICKUP). The order goes back to
   * SEARCHING_CAPTAIN and the reserved commission is refunded.
   * Chat is closed with REASSIGNED reason.
   */
  async release(orderId: string, captainId: string) {
    const order = await this.prisma.$transaction(async (tx) => {
      const current = await tx.order.findUnique({ where: { id: orderId } });
      if (!current || current.captainId !== captainId) {
        throw new UnprocessableEntityException('This order cannot be released');
      }
      if (current.status !== OrderStatus.ACCEPTED && current.status !== OrderStatus.ARRIVED_AT_PICKUP) {
        throw new UnprocessableEntityException('This order cannot be released after pickup');
      }
      const pricing = await tx.pricingSettings.upsert({ where: { id: 'default' }, update: {}, create: {} });
      const captainReleaseRefundDelayed = pricing.captainReleaseRefundDelayed ?? false;

      // Update order status regardless.
      const released = await tx.order.update({
        where: { id: orderId },
        data: { captainId: null, status: OrderStatus.SEARCHING_CAPTAIN, acceptedAt: null },
      });

      if (captainReleaseRefundDelayed) {
        // Delayed refund: create a case instead of immediate commission refund.
        const delayHours = Number(pricing.commissionRefundDelayHours ?? 24);
        const dueAt = new Date(Date.now() + delayHours * 60 * 60 * 1000);
        await this.createCommissionRefundCase(tx, current, CommissionRefundSource.CAPTAIN_RELEASE, delayHours);
        await this.orderEvents.record(tx, {
          orderId,
          fromStatus: current.status,
          toStatus: OrderStatus.SEARCHING_CAPTAIN,
          actorId: captainId,
          actorRole: EventActor.CAPTAIN,
          note: 'Released by captain with delayed refund case',
        });
      } else {
        // Immediate refund (legacy behaviour).
        await this.refundCommission(tx, captainId, current, 'Commission refunded on captain release');
        await this.orderEvents.record(tx, {
          orderId,
          fromStatus: current.status,
          toStatus: OrderStatus.SEARCHING_CAPTAIN,
          actorId: captainId,
          actorRole: EventActor.CAPTAIN,
          note: 'Released by captain',
        });
      }

      return released;
    });
    if (order) {
      await this.notifyClient(order, 'جارٍ البحث عن مندوب جديد', `اعتذر المندوب عن الطلب ${order.reference}. نبحث لك عن مندوب آخر.`);
      // Close chat room with REASSIGNED reason
      await this.chat.closeChatForOrder(order.id, 'REASSIGNED');
    }
    return order;
  }

  /**
   * Order timeline for the owning client or the assigned captain.
   * Ownership is enforced via getForUser; actor ids are stripped so neither
   * party sees the other side's internal identifiers.
   */
  async eventsForUser(id: string, user: { id: string; role: UserRole }) {
    await this.getForUser(id, user);
    const events = await this.orderEvents.list(id);
    return events.map(({ actorId: _actorId, ...event }) => event);
  }

  /**
   * Proofs visible to the owning client or the assigned captain. Admin reads
   * go through /admin/orders/:id/proofs, behind the OPERATIONS section guard.
   * Internal file paths stay hidden; clients fetch photos via the dedicated
   * photo endpoint below.
   */
  async proofsForUser(id: string, user: { id: string; role: UserRole }) {
    await this.getForUser(id, user);
    const proofs = await this.prisma.orderProof.findMany({ where: { orderId: id }, orderBy: { createdAt: 'asc' } });
    return proofs.map((proof) => ({
      id: proof.id,
      type: proof.type,
      note: proof.note,
      capturedById: proof.capturedById,
      hasPhoto: !!proof.photoPath,
      createdAt: proof.createdAt,
    }));
  }

  /**
   * Resolves a proof photo for streaming. Ownership is enforced first, then
   * the stored key must belong to this order and this proof kind. Legacy rows
   * that still point at the deleted local disk answer 404 instead of crashing.
   */
  async proofPhotoForUser(orderId: string, proofId: string, user: { id: string; role: UserRole }) {
    await this.getForUser(orderId, user);
    const proof = await this.prisma.orderProof.findUnique({ where: { id: proofId } });
    if (!proof || proof.orderId !== orderId) {
      throw new NotFoundException(PROOF_FILE_UNAVAILABLE_MESSAGE);
    }
    const kind = proof.type === ProofType.PICKUP ? 'pickup' : 'delivery';
    const key = normalizeOrderProofKey(proof.photoPath);
    if (!isOrderProofKeyForOrder(key, orderId, kind)) {
      throw new NotFoundException(PROOF_FILE_UNAVAILABLE_MESSAGE);
    }
    const object = await this.proofStorage.get(key);
    if (!object) throw new NotFoundException(PROOF_FILE_UNAVAILABLE_MESSAGE);
    return { ...object, key, contentType: proofContentTypeFromKey(key) };
  }

  /**
   * The client-owner view of the pickup proof. For invoice-required
   * categories this photo is the captain's purchase invoice, so it gets a
   * dedicated owner-checked resource instead of exposing the full proof list
   * (the captain and admins keep using the shared proofs endpoints).
   */
  async pickupProofForUser(orderId: string, user: { id: string; role: UserRole }) {
    await this.assertClientOwnsOrder(orderId, user);
    const proof = await this.prisma.orderProof.findFirst({
      where: { orderId, type: ProofType.PICKUP },
      select: {
        id: true,
        note: true,
        capturedById: true,
        photoPath: true,
        createdAt: true,
      },
    });
    if (!proof) throw new NotFoundException('Pickup proof not found');
    return {
      id: proof.id,
      type: ProofType.PICKUP,
      note: proof.note,
      capturedById: proof.capturedById,
      hasPhoto: !!proof.photoPath,
      createdAt: proof.createdAt,
    };
  }

  /** Streams the pickup proof photo to the client who owns the order. */
  async pickupProofPhotoForUser(orderId: string, user: { id: string; role: UserRole }) {
    await this.assertClientOwnsOrder(orderId, user);
    const proof = await this.prisma.orderProof.findFirst({
      where: { orderId, type: ProofType.PICKUP },
      select: { photoPath: true },
    });
    const key = normalizeOrderProofKey(proof?.photoPath);
    if (!isOrderProofKeyForOrder(key, orderId, 'pickup')) {
      throw new NotFoundException(PROOF_FILE_UNAVAILABLE_MESSAGE);
    }
    const object = await this.proofStorage.get(key);
    if (!object) throw new NotFoundException(PROOF_FILE_UNAVAILABLE_MESSAGE);
    return { ...object, key, contentType: proofContentTypeFromKey(key) };
  }

  /** Screens that surface the invoice are for the client who owns the order. */
  private async assertClientOwnsOrder(orderId: string, user: { id: string; role: UserRole }) {
    if (user.role !== UserRole.CLIENT) throw new ForbiddenException();
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { clientId: true },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (order.clientId !== user.id) throw new ForbiddenException();
  }

  /**
   * Serves the captain's profile photo to the order owner or the assigned
   * captain after acceptance. The stored path is confined to that captain's upload folder,
   * and non-image documents are never exposed through this endpoint.
   */
  async captainPhotoForUser(orderId: string, user: { id: string; role: UserRole }) {
    const order = await this.getForUser(orderId, user);
    if (!order.captainId) throw new NotFoundException('Captain photo not found');
    const profile = await this.prisma.captainProfile.findUnique({
      where: { userId: order.captainId },
      select: { profilePhotoDocument: true },
    });
    const key = storedDocumentKey(profile?.profilePhotoDocument);
    // Anchor the key to this captain's folder, so a stored value like
    // `captains/cap1/../cap2/photo.jpg` cannot leak another captain.
    if (!key || !belongsToCaptain(key, order.captainId)) {
      throw new NotFoundException('Captain photo not found');
    }
    // Only still images are exposed here; a PDF or any other document stored
    // in the same captain folder must never be served through this endpoint.
    const extension = key.slice(key.lastIndexOf('.')).toLowerCase();
    if (extension !== '.png' && extension !== '.jpg' && extension !== '.jpeg') {
      throw new NotFoundException('Captain photo not found');
    }
    const object = await this.storage.get(key);
    if (!object) throw new NotFoundException('Captain photo is missing');
    if (object.contentType !== 'image/png' && object.contentType !== 'image/jpeg') {
      throw new NotFoundException('Captain photo not found');
    }
    return object;
  }

  wallet(userId: string) {
    return this.prisma.wallet.findUnique({ where: { userId }, include: { user: { select: { id: true, name: true } } } });
  }

  transactions(userId: string) {
    return this.prisma.walletTransaction.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 100 });
  }
}

const sensitiveCategories: ShipmentCategory[] = [
  ShipmentCategory.MEDICINES,
  ShipmentCategory.PURCHASES,
  ShipmentCategory.FOOD,
  ShipmentCategory.ELECTRONICS,
];

function arabicTripUpdate(next: OrderStatus) {
  if (next === OrderStatus.ARRIVED_AT_PICKUP) return 'وصل المندوب إلى موقع الاستلام';
  if (next === OrderStatus.ON_THE_WAY) return 'الشحنة في الطريق إليك';
  return next;
}

function isSensitiveCategory(category: ShipmentCategory) {
  return sensitiveCategories.includes(category);
}

function ackRequired(type: PolicyAcknowledgementType, details: Record<string, string> = {}) {
  return new ForbiddenException({ code: 'ACK_REQUIRED', type, policyVersion: POLICY_VERSION, ...details });
}