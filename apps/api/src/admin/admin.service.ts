import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional, UnprocessableEntityException } from '@nestjs/common';
import { CaptainAdvanceKind, CaptainAdvanceStatus, AdvanceRequestStatus, CaptainStatus, EventActor, NotificationType, OrderStatus, PolicyAcknowledgementType, Prisma, TopUpStatus, UserRole, WalletTransactionType, CommissionRefundStatus, CommissionRefundSource, AdminSection } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OrderEventsService } from '../order-events/order-events.service';
import { ChatService } from '../firebase/chat.service';
import { FcmService } from '../firebase/fcm.service';
import { AdminOrderDto } from './dto/admin-order.dto';
import { AdminCaptainsQueryDto } from './dto/admin-captains-query.dto';
import { AdminCaptainsMapQueryDto } from './dto/admin-captains-map-query.dto';
import {
  buildCaptainMap,
  CAPTAIN_MAP_ACTIVE_ORDER_STATUSES,
  CAPTAIN_MAP_CACHE_MAX_ENTRIES,
  CAPTAIN_MAP_CACHE_TTL_MS,
  CAPTAIN_MAP_MAX_RESULTS,
  CaptainMapResult,
  CaptainMapStatus,
} from './captain-map';
import { AdminOrdersQueryDto } from './dto/admin-orders-query.dto';
import { AdminTransactionsQueryDto } from './dto/admin-transactions-query.dto';
import { UpdatePricingDto } from './dto/update-pricing.dto';
import { AdminTopUpsQueryDto } from '../topups/dto/admin-topups-query.dto';
import { AdminAcknowledgementsQueryDto } from './dto/admin-acknowledgements-query.dto';
import { isOrderProofKeyForOrder, normalizeOrderProofKey, proofContentTypeFromKey } from '../orders/proof-upload';
import { NationalIdCryptoService } from '../captains/national-id-crypto.service';
import { StorageService } from '../storage/storage.service';
import { OrderProofStorageService } from '../storage/order-proof-storage.service';
import { PROOF_FILE_UNAVAILABLE_MESSAGE } from '../storage/object-storage';
import { ReferralService } from '../referrals/referral.service';
import { belongsToCaptain, documentField, isDocumentType, storedDocumentKey } from '../storage/document-types';
import {
  describeDocuments,
  missingRequiredDocuments,
  resolveDocumentStates,
} from '../storage/captain-documents';
import {
  approveDocumentReview,
  hasSubmittedDocumentReview,
  readDocumentReviews,
  requestDocumentReupload as buildDocumentReuploadRequest,
} from '../storage/document-review';
import { MISSING_DOCUMENT_MESSAGE } from '../storage/object-storage';
import { AdminAdvancesQueryDto } from './dto/admin-advances-query.dto';
import { AdminAdvanceRequestsQueryDto } from './dto/admin-advance-requests-query.dto';
import { ApproveAdvanceRequestDto } from './dto/approve-advance-request.dto';
import { RejectAdvanceRequestDto } from './dto/reject-advance-request.dto';
import { CloseCaptainAdvanceDto } from './dto/close-captain-advance.dto';
import { CreateCaptainAdvanceDto } from './dto/create-captain-advance.dto';
import { AdminCommissionRefundsQueryDto } from './dto/admin-commission-refunds-query.dto';
import { maxOpenTotal, perAdvanceMax } from '../common/advance-limits';
import {
  commissionForPrice,
  effectiveCommissionPercent,
  isPromoActive,
} from '../welcome-offer/commission';
import { WelcomeOfferService } from '../welcome-offer/welcome-offer.service';
import type { AdminAccessSnapshot } from './admin-access.decorators';

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);
  private readonly captainMapCache = new Map<string, { expiresAt: number; value: CaptainMapResult }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly orderEvents: OrderEventsService,
    private readonly chat: ChatService,
    private readonly crypto: NationalIdCryptoService,
    private readonly storage: StorageService,
    private readonly fcm: FcmService,
    private readonly proofStorage: OrderProofStorageService,
    private readonly welcomeOffer: WelcomeOfferService,
    @Optional() private readonly referrals?: ReferralService,
  ) {}

  async dashboard(access?: AdminAccessSnapshot) {
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
    sevenDaysAgo.setHours(0, 0, 0, 0);

    const [clients, captains, pendingCaptains, openOrders, totalOrders, completed, recentOrders, pastCompletedOrders] = await Promise.all([
      this.prisma.user.count({ where: { role: UserRole.CLIENT } }),
      this.prisma.captainProfile.count({ where: { status: CaptainStatus.ACTIVE } }),
      this.prisma.captainProfile.count({ where: { status: CaptainStatus.PENDING } }),
      this.prisma.order.count({ where: { status: { in: [OrderStatus.PENDING, OrderStatus.SEARCHING_CAPTAIN, OrderStatus.ACCEPTED, OrderStatus.ARRIVED_AT_PICKUP, OrderStatus.PICKED_UP, OrderStatus.ON_THE_WAY] } } }),
      this.prisma.order.count(),
      this.prisma.order.aggregate({ where: { status: OrderStatus.COMPLETED }, _count: { id: true }, _sum: { price: true, commission: true } }),
      this.prisma.order.findMany({ take: 8, orderBy: { createdAt: 'desc' }, include: { client: { select: { name: true } }, captain: { select: { name: true } } } }),
      this.prisma.order.findMany({
        where: {
          status: OrderStatus.COMPLETED,
          createdAt: { gte: sevenDaysAgo },
        },
        select: { createdAt: true, price: true, commission: true },
      }),
    ]);

    const dayMap = new Map<string, { date: string; day: string; revenue: number; commission: number; orders: number }>();
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const iso = d.toISOString().slice(0, 10);
      const dayName = d.toLocaleDateString('en-US', { weekday: 'short' });
      dayMap.set(iso, { date: iso, day: dayName, revenue: 0, commission: 0, orders: 0 });
    }

    if (Array.isArray(pastCompletedOrders)) {
      for (const order of pastCompletedOrders) {
        const iso = order.createdAt ? new Date(order.createdAt).toISOString().slice(0, 10) : '';
        const entry = dayMap.get(iso);
        if (entry) {
          entry.revenue += Number(order.price ?? 0);
          entry.commission += Number(order.commission ?? 0);
          entry.orders += 1;
        }
      }
    }

    return this.scopeDashboard({
      clients, captains, pendingCaptains, openOrders, totalOrders,
      completedOrders: completed._count.id,
      revenue: Number(completed._sum.price ?? 0),
      commission: Number(completed._sum.commission ?? 0),
      recentOrders,
      weeklyRevenue: Array.from(dayMap.values()),
    }, access);
  }

  /**
   * An owner gets the full dashboard. A section-scoped admin only gets the
   * numbers owned by their sections; everything else is zeroed/emptied so the
   * dashboard never leaks finance, clients or captain counts sideways.
   */
  private scopeDashboard<T extends {
    clients: number;
    captains: number;
    pendingCaptains: number;
    openOrders: number;
    totalOrders: number;
    completedOrders: number;
    revenue: number;
    commission: number;
    recentOrders: unknown[];
    weeklyRevenue: unknown[];
  }>(full: T, access?: AdminAccessSnapshot) {
    if (!access || access.isOwner) {
      return {
        ...full,
        scope: 'FULL' as const,
        access: access
          ? { isOwner: true, implicitOwner: access.implicitOwner, sections: access.sections }
          : undefined,
      };
    }

    const has = (section: string) =>
      access.sections.some((row) => row.section === section);
    const scoped = { ...full };

    if (!has('OPERATIONS')) {
      scoped.openOrders = 0;
      scoped.totalOrders = 0;
      scoped.completedOrders = 0;
      // Recent orders carry client/captain names: operations data only.
      scoped.recentOrders = [];
    }
    if (!has('CAPTAINS')) {
      scoped.captains = 0;
      scoped.pendingCaptains = 0;
    }
    if (!has('SUPPORT')) {
      scoped.clients = 0;
    }
    if (!has('FINANCE')) {
      scoped.revenue = 0;
      scoped.commission = 0;
      scoped.weeklyRevenue = [];
    }

    return {
      ...scoped,
      scope: 'PARTIAL' as const,
      access: {
        isOwner: false,
        implicitOwner: access.implicitOwner,
        sections: access.sections,
      },
    };
  }

  orders(query: AdminOrdersQueryDto) {
    const where: Prisma.OrderWhereInput = {};
    if (query.status) where.status = query.status as OrderStatus;
    if (query.captainId) where.captainId = query.captainId;
    if (query.clientId) where.clientId = query.clientId;
    if (query.from || query.to) {
      where.createdAt = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: new Date(query.to) } : {}),
      };
    }
    return this.prisma.order.findMany({
      where, take: query.take ?? 100, skip: query.skip ?? 0,
      orderBy: { createdAt: 'desc' },
      include: {
        client: { select: { id: true, name: true, email: true, phone: true } },
        captain: { select: { id: true, name: true, phone: true } },
      },
    });
  }

  async captains(query: AdminCaptainsQueryDto) {
    const items = await this.prisma.captainProfile.findMany({
      where: query.status ? { status: query.status as CaptainStatus } : {},
      orderBy: { createdAt: 'desc' },
      include: {
        user: { select: { id: true, name: true, email: true, phone: true, wallet: true } },
      },
    });
    return items.map((c) => {
      const rest = c as any;
      delete rest.nationalIdEncrypted;
      delete rest.nationalIdHash;
      rest.hasSubmittedDocuments = hasSubmittedDocumentReview(rest.documentReview);
      delete rest.documentReview;
      return rest;
    });
  }

  /**
   * Live map snapshot for the admin dashboard.
   *
   * Only approved (CaptainProfile.status = ACTIVE) and unsuspended users are
   * eligible; suspended, rejected and pending captains are excluded from both
   * the list and the summary. One Prisma call fetches the eligible profiles and
   * their newest active order (nested select, no per-row queries). The response
   * never selects phone, email, documents, wallet or payment data.
   */
  async captainsMap(query: AdminCaptainsMapQueryDto): Promise<CaptainMapResult> {
    const statuses = query.status ?? [];
    const search = query.q?.trim() ?? '';
    const take = Math.min(query.take ?? CAPTAIN_MAP_MAX_RESULTS, CAPTAIN_MAP_MAX_RESULTS);
    // Filters are part of the key so different map views never share a payload.
    const cacheKey = `${statuses.join(',')}|${search.toLowerCase()}|${take}`;
    const cached = this.readCaptainMapCache(cacheKey);
    if (cached) {
      this.logCaptainMap(statuses, search, take, cached);
      return cached;
    }

    const profiles = await this.prisma.captainProfile.findMany({
      where: {
        status: CaptainStatus.ACTIVE,
        user: { role: UserRole.CAPTAIN, suspendedAt: null },
      },
      select: {
        userId: true,
        vehicleType: true,
        rating: true,
        isOnline: true,
        lastLat: true,
        lastLng: true,
        lastSeenAt: true,
        user: {
          select: {
            id: true,
            name: true,
            captainOrders: {
              where: { status: { in: [...CAPTAIN_MAP_ACTIVE_ORDER_STATUSES] } },
              select: { id: true },
              orderBy: { acceptedAt: 'desc' },
              take: 1,
            },
          },
        },
      },
      orderBy: { userId: 'asc' },
    });

    const result = buildCaptainMap(profiles, new Date(), { statuses, q: search, take });
    this.writeCaptainMapCache(cacheKey, result);
    this.logCaptainMap(statuses, search, take, result);
    return result;
  }

  /** Logs counts only: no names, phone numbers or coordinates. */
  private logCaptainMap(
    statuses: CaptainMapStatus[],
    search: string,
    take: number,
    result: CaptainMapResult,
  ) {
    this.logger.log(
      `admin captain map requested status=${statuses.length ? statuses.join(',') : 'all'}`
        + ` search=${search ? 'yes' : 'no'} take=${take} returned=${result.captains.length}`
        + ` active=${result.summary.active} busy=${result.summary.busy}`
        + ` inactive=${result.summary.inactive} noLocation=${result.summary.noLocation}`,
    );
  }

  private readCaptainMapCache(key: string): CaptainMapResult | null {
    const entry = this.captainMapCache.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.captainMapCache.delete(key);
      return null;
    }
    return entry.value;
  }

  private writeCaptainMapCache(key: string, value: CaptainMapResult) {
    if (this.captainMapCache.size >= CAPTAIN_MAP_CACHE_MAX_ENTRIES) {
      const oldest = this.captainMapCache.keys().next().value;
      if (oldest) this.captainMapCache.delete(oldest);
    }
    this.captainMapCache.set(key, { expiresAt: Date.now() + CAPTAIN_MAP_CACHE_TTL_MS, value });
  }

  async captain(userId: string) {
    await this.assertCaptainTarget(userId);
    const profile = await this.prisma.captainProfile.findUnique({
      where: { userId },
      include: {
        user: { select: { id: true, name: true, email: true, phone: true, wallet: true } },
      },
    });
    if (!profile) throw new NotFoundException('Captain application not found');
    const rest = profile as any;
    delete rest.nationalIdEncrypted;
    delete rest.nationalIdHash;
    // `uploaded | pending | missing` per document type, resolved with a single
    // bucket listing. Existing profile fields are left untouched for app 1.0.5.
    rest.documentStates = await resolveDocumentStates(this.storage, userId, profile);
    rest.documentReviews = readDocumentReviews(rest.documentReview);
    delete rest.documentReview;
    return rest;
  }

  transactions(query: AdminTransactionsQueryDto) {
    const where: Prisma.WalletTransactionWhereInput = {};
    if (query.type) where.type = query.type as WalletTransactionType;
    if (query.userId) where.userId = query.userId;
    if (query.orderId) where.orderId = query.orderId;
    return this.prisma.walletTransaction.findMany({
      where, take: query.take ?? 100, skip: query.skip ?? 0,
      orderBy: { createdAt: 'desc' },
      include: {
        user: { select: { id: true, name: true, email: true } },
        order: { select: { id: true, reference: true } },
      },
    });
  }

  topUps(query: AdminTopUpsQueryDto) {
    const where: Prisma.TopUpWhereInput = {};
    if (query.status) where.status = query.status as TopUpStatus;
    if (query.userId) where.userId = query.userId;
    return this.prisma.topUp.findMany({
      where, take: query.take ?? 100, skip: query.skip ?? 0,
      orderBy: { createdAt: 'desc' },
      include: { user: { select: { id: true, name: true, email: true } } },
    });
  }

  /**
   * Full order timeline for admins, enriched with the actor's name.
   */
  async getOrderEvents(orderId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, select: { id: true } });
    if (!order) throw new NotFoundException('Order not found');
    const events = await this.orderEvents.list(orderId);
    const actorIds = [...new Set(events.map((event) => event.actorId).filter((id): id is string => !!id))];
    const actors = actorIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } })
      : [];
    const names = new Map(actors.map((actor) => [actor.id, actor.name]));
    return events.map((event) => ({ ...event, actorName: event.actorId ? names.get(event.actorId) ?? null : null }));
  }

  /**
   * Proofs for admins. Internal file paths stay hidden; photos stream through
   * the ownership-checked user photo endpoint, which also allows ADMIN.
   */
  async orderProofs(orderId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, select: { id: true } });
    if (!order) throw new NotFoundException('Order not found');
    const proofs = await this.prisma.orderProof.findMany({ where: { orderId }, orderBy: { createdAt: 'asc' } });
    const ids = [...new Set(proofs.map((proof) => proof.capturedById))];
    const users = ids.length
      ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
      : [];
    const names = new Map(users.map((user) => [user.id, user.name]));
    return proofs.map(({ photoPath: _photoPath, ...proof }) => ({
      ...proof,
      capturedByName: names.get(proof.capturedById) ?? null,
      hasPhoto: !!_photoPath,
    }));
  }

  acknowledgements(query: AdminAcknowledgementsQueryDto) {
    const where: Prisma.PolicyAcknowledgementWhereInput = {};
    if (query.userId) where.userId = query.userId;
    if (query.orderId) where.orderId = query.orderId;
    if (query.type) where.type = query.type as PolicyAcknowledgementType;
    if (query.from || query.to) {
      where.createdAt = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: new Date(query.to) } : {}),
      };
    }
    return this.prisma.policyAcknowledgement.findMany({
      where,
      take: Math.min(query.take ?? 100, 100),
      skip: query.skip ?? 0,
      orderBy: { createdAt: 'desc' },
      include: {
        user: { select: { id: true, name: true, role: true } },
        order: { select: { id: true, reference: true, category: true } },
      },
    });
  }

  async orderInvoice(orderId: string) {
    const invoice = await this.prisma.purchaseInvoice.findUnique({ where: { orderId } });
    if (!invoice) throw new NotFoundException('Invoice not found');
    const { photoPath, ...visible } = invoice;
    return { ...visible, hasPhoto: !!photoPath };
  }

  async orderInvoicePhoto(orderId: string) {
    const invoice = await this.prisma.purchaseInvoice.findUnique({ where: { orderId }, select: { photoPath: true } });
    const key = normalizeOrderProofKey(invoice?.photoPath);
    if (!isOrderProofKeyForOrder(key, orderId, 'invoice')) {
      throw new NotFoundException(PROOF_FILE_UNAVAILABLE_MESSAGE);
    }
    const object = await this.proofStorage.get(key);
    if (!object) throw new NotFoundException(PROOF_FILE_UNAVAILABLE_MESSAGE);
    return { ...object, key, contentType: proofContentTypeFromKey(key) };
  }

  async captainDocument(userId: string, type: string) {
    const field = documentField(type);
    if (!field) throw new NotFoundException('Document not found');
    await this.assertCaptainTarget(userId);
    const profile = await this.prisma.captainProfile.findUnique({ where: { userId } });
    const key = storedDocumentKey(profile?.[field]);
    if (!key) throw new NotFoundException('Document has not been uploaded');
    // The same ownership rule the captain endpoint uses; a stored value that
    // points at another captain is treated as not found, never served.
    if (!belongsToCaptain(key, userId)) throw new NotFoundException('Document not found');

    const object = await this.storage.get(key);
    if (!object) throw new NotFoundException(MISSING_DOCUMENT_MESSAGE);
    return object;
  }

  clients() {
    return this.prisma.user.findMany({ where: { role: UserRole.CLIENT }, select: {
      id: true, name: true, email: true, phone: true, suspendedAt: true, createdAt: true,
      _count: { select: { clientOrders: true } },
    }, orderBy: { createdAt: 'desc' }, take: 200 });
  }

  wallets() {
    return this.prisma.user.findMany({
      where: { role: UserRole.CAPTAIN },
      select: {
        id: true, name: true, email: true, wallet: true,
        walletTransactions: { orderBy: { createdAt: 'desc' }, take: 20 },
      },
      orderBy: { name: 'asc' }, take: 200,
    });
  }

  pricing() {
    return this.prisma.pricingSettings.upsert({ where: { id: 'default' }, update: {}, create: {} });
  }

  savePricing(input: UpdatePricingDto) {
    return this.prisma.pricingSettings.upsert({ where: { id: 'default' }, create: input, update: input });
  }

  async reviewCaptain(userId: string, status: CaptainStatus, reason?: string) {
    await this.assertCaptainTarget(userId);
    const current = await this.prisma.captainProfile.findUnique({ where: { userId } });
    if (!current) throw new NotFoundException('Captain application not found');

    const approval = status === CaptainStatus.ACTIVE && current.status !== CaptainStatus.SUSPENDED;
    if (approval) {
      // Approval requires the objects to be present in storage, not just a path
      // in the database. Existing ACTIVE/SUSPENDED captains are never blocked by
      // the newly added document; only pending or rejected applications need it.
      const missing = await missingRequiredDocuments(this.storage, userId, current);
      if (missing.length) {
        throw new UnprocessableEntityException(
          `لا يمكن اعتماد الحساب: المستندات التالية ناقصة أو مفقودة: ${describeDocuments(missing)}`,
        );
      }
    }

    const rejection = status === CaptainStatus.REJECTED;
    const trimmedReason = (reason ?? '').trim();
    if (rejection && trimmedReason.length < 3) {
      throw new BadRequestException('A rejection reason is required');
    }

    const captain = await this.prisma.captainProfile.update({
      where: { userId },
      data: {
        status,
        reviewedAt: new Date(),
        ...(approval ? { approvedAt: new Date(), rejectionReason: null } : {}),
        ...(rejection ? { rejectionReason: trimmedReason } : {}),
      },
    });
    const messages: Partial<Record<CaptainStatus, [string, string]>> = {
      [CaptainStatus.ACTIVE]: current.status === CaptainStatus.SUSPENDED
        ? ['تم استعادة حسابك', 'تم استعادة حساب المندوب. يمكنك قبول الطلبات مرة أخرى.']
        : ['تم اعتماد حسابك', 'تم اعتماد حساب المندوب. يمكنك الآن قبول الطلبات.'],
      [CaptainStatus.REJECTED]: ['تم رفض طلبك', trimmedReason
        ? `تم رفض طلب الانضمام: ${trimmedReason}. يمكنك تحديث مستنداتك وإعادة الإرسال.`
        : 'طلبك يحتاج إلى مراجعة. يرجى التواصل مع الدعم.'],
      [CaptainStatus.SUSPENDED]: ['تم إيقاف حسابك', 'تم إيقاف حساب المندوب. يرجى التواصل مع الدعم.'],
    };
    const message = messages[status];
    if (message) {
      // The push mirrors the in-app row, so it is only sent once that row was
      // stored. Both use the same text to avoid contradicting each other.
      let stored = false;
      try {
        await this.notifications.create(userId, message[0], message[1], NotificationType.CAPTAIN, {
          screen: 'CAPTAIN_REVIEW',
          status,
        });
        stored = true;
      } catch {
        // Notifications are non-critical.
      }
      if (stored) {
        this.pushCaptainReview(userId, message[0], message[1], {
          type: 'captain_status',
          screen: 'CAPTAIN_REVIEW',
          status: status as string,
        });
      }
    }

    // First-time approval only: suspended captains who are re-activated keep
    // their existing grant (or stay without one for the manual admin grant).
    const firstApproval =
      status === CaptainStatus.ACTIVE &&
      current.status !== CaptainStatus.ACTIVE &&
      current.status !== CaptainStatus.SUSPENDED;
    if (firstApproval) {
      try {
        await this.welcomeOffer.ensureGrant(userId);
      } catch (error) {
        // The approval is already saved; a bonus failure must never undo it.
        this.logger.warn(
          `Welcome offer grant was not created (${error instanceof Error ? error.name : 'UnknownError'})`,
        );
      }
    }
    return captain;
  }

  /**
   * Asks a captain to upload one document again. The captain status is never
   * changed here: approval/suspension stays an explicit admin decision.
   */
  async requestDocumentReupload(
    userId: string,
    type: string,
    reason: unknown,
    adminId: string,
  ) {
    if (!isDocumentType(type)) throw new BadRequestException('Unknown document type');
    await this.assertCaptainTarget(userId);
    const cleaned = this.cleanDocumentReviewReason(reason);
    const profile = await this.prisma.captainProfile.findUnique({
      where: { userId },
      select: { documentReview: true },
    });
    if (!profile) throw new NotFoundException('Captain application not found');

    const documentReview = buildDocumentReuploadRequest(profile.documentReview, type, cleaned, adminId);
    await this.prisma.captainProfile.update({
      where: { userId },
      data: { documentReview: documentReview as Prisma.InputJsonValue },
    });

    let stored = false;
    try {
      await this.notifications.create(
        userId,
        'مطلوب إعادة رفع مستند',
        cleaned,
        NotificationType.CAPTAIN,
        {
          screen: 'CAPTAIN_REVIEW',
          docType: type,
          reason: cleaned,
          route: '/captain-documents',
        },
      );
      stored = true;
    } catch {
      // The request is already stored; a notification failure must not undo it.
      this.logger.warn('Could not notify captain about a document re-upload request');
    }
    if (stored) {
      this.pushCaptainReview(userId, 'مطلوب إعادة رفع مستند', cleaned, {
        type: 'captain_status',
        screen: 'CAPTAIN_REVIEW',
        docType: type,
        reason: cleaned,
        route: '/captain-documents',
      });
    }

    this.logger.log(`admin document re-upload requested type=${type}`);
    return { documentReviews: readDocumentReviews(documentReview) };
  }

  /**
   * Fire-and-forget FCM mirror of a CAPTAIN_REVIEW notification. The admin
   * action has already committed, so a push failure is logged without the
   * token, the rejection reason or any personal data, and it never delays or
   * fails the response. The recipient is usually PENDING/REJECTED, so this
   * must not be gated on being online or ACTIVE.
   */
  private pushCaptainReview(
    userId: string,
    title: string,
    body: string,
    data: Record<string, string>,
  ) {
    try {
      void this.fcm.notifyUser(userId, title, body, data).catch(() => {
        this.logger.warn('Could not push a captain review notification');
      });
    } catch {
      this.logger.warn('Could not push a captain review notification');
    }
  }

  /** Accepts a document that the captain re-uploaded after a request. */
  async acceptCaptainDocument(userId: string, type: string, adminId: string) {
    if (!isDocumentType(type)) throw new BadRequestException('Unknown document type');
    await this.assertCaptainTarget(userId);
    const profile = await this.prisma.captainProfile.findUnique({
      where: { userId },
      select: { documentReview: true },
    });
    if (!profile) throw new NotFoundException('Captain application not found');

    const current = readDocumentReviews(profile.documentReview)[type];
    if (current && current.status !== 'SUBMITTED') {
      throw new BadRequestException('Document can only be accepted after it is re-uploaded');
    }

    const documentReview = approveDocumentReview(
      profile.documentReview,
      type,
      adminId,
    );
    await this.prisma.captainProfile.update({
      where: { userId },
      data: { documentReview: documentReview as Prisma.InputJsonValue },
    });

    this.logger.log(`admin document accepted type=${type}`);
    return { documentReviews: readDocumentReviews(documentReview) };
  }

  private cleanDocumentReviewReason(reason: unknown): string {
    const cleaned = typeof reason === 'string' ? reason.replace(/\s+/g, ' ').trim() : '';
    if (cleaned.length < 3 || cleaned.length > 300) {
      throw new BadRequestException(
        'A re-upload reason of 3 to 300 characters is required',
      );
    }
    return cleaned;
  }

  /**
   * Every /admin/captains/:userId action must target a real captain. Section
   * permissions only prove what the actor may do; they say nothing about the
   * target, so an ADMIN or CLIENT id must never reach a captain mutation.
   */
  private async assertCaptainTarget(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true },
    });
    if (!user || user.role !== UserRole.CAPTAIN) {
      throw new NotFoundException('Captain application not found');
    }
  }

  /**
   * Suspending a user is target-dependent:
   * - ADMIN (implicit or explicit): owner only, and nobody may suspend self.
   * - CAPTAIN: CAPTAINS/EDIT.
   * - CLIENT: SUPPORT/EDIT.
   * The permission check lives here (not only on the decorator) because the
   * required section depends on the role of the target user.
   */
  async suspendUser(
    userId: string,
    suspended: boolean,
    actor: { id: string; access: AdminAccessSnapshot },
  ) {
    const target = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true },
    });
    if (!target) throw new NotFoundException('User not found');

    if (target.id === actor.id && suspended) {
      throw new BadRequestException({
        code: 'ADMIN_SELF_SUSPEND',
        message: 'لا يمكنك إيقاف حسابك بنفسك.',
      });
    }

    if (target.role === UserRole.ADMIN) {
      if (!actor.access.isOwner) {
        throw new ForbiddenException({
          code: 'ADMIN_TARGET_OWNER_ONLY',
          message: 'إيقاف حساب مسؤول آخر متاح لمالك النظام فقط.',
        });
      }
    } else if (target.role === UserRole.CAPTAIN) {
      if (!actor.access.isOwner && !this.hasSectionEdit(actor.access, 'CAPTAINS')) {
        throw new ForbiddenException({
          code: 'ADMIN_SECTION_REQUIRED',
          message: 'إيقاف الكباتن يتطلب صلاحية تعديل قسم الكباتن.',
        });
      }
    } else if (target.role === UserRole.CLIENT) {
      if (!actor.access.isOwner && !this.hasSectionEdit(actor.access, 'SUPPORT')) {
        throw new ForbiddenException({
          code: 'ADMIN_SECTION_REQUIRED',
          message: 'إيقاف العملاء يتطلب صلاحية تعديل قسم الدعم.',
        });
      }
    } else if (!actor.access.isOwner) {
      throw new ForbiddenException({
        code: 'ADMIN_TARGET_OWNER_ONLY',
        message: 'هذا الحساب متاح لمالك النظام فقط.',
      });
    }

    const user = await this.prisma.user.update({ where: { id: userId }, data: { suspendedAt: suspended ? new Date() : null }, select: { id: true, name: true, suspendedAt: true } }).catch(() => null);
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  private hasSectionEdit(access: AdminAccessSnapshot, section: AdminSection) {
    return access.sections.some(
      (row) => row.section === section && row.level === 'EDIT',
    );
  }

  /**
   * Get chat data for an order (meta + messages) - Admin only
   */
  async getOrderChat(orderId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, select: { id: true } });
    if (!order) throw new NotFoundException('Order not found');

    const [meta, messages] = await Promise.all([
      this.chat.getChatMeta(orderId),
      this.chat.getChatMessages(orderId, 500),
    ]);

    return { meta, messages };
  }

  /**
   * Admin override: reassign captain and/or force any status.
   * Money rules:
   * - New assignee (unless cancelling): must be ACTIVE + cover commission -> reserve.
   * - Reassign: immediate COMMISSION_REFUND to previous holder.
   * - Admin cancel of assigned ACCEPTED/ARRIVED_AT_PICKUP: creates a delayed
   *   CommissionRefundCase (same delay as client cancel). No immediate refund.
   * - Unassign without explicit status returns the order to SEARCHING_CAPTAIN
   *   with immediate refund to previous holder.
   */
  updateOrder(orderId: string, input: AdminOrderDto, adminId?: string) {
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order) throw new NotFoundException('Order not found');
      // The amount the current/previous captain actually paid. It may be the
      // promo amount, so every refund path must use this snapshot.
      const previousCommission = new Prisma.Decimal(order.commission);
      let nextCommission: Prisma.Decimal | null = null;
      let nextCommissionPercent: number | null = null;
      let nextGrantId: string | null = null;

      const TERMINAL_STATUSES: OrderStatus[] = [OrderStatus.COMPLETED, OrderStatus.CANCELLED];
      const currentStatus: OrderStatus = order.status;
      if (TERMINAL_STATUSES.includes(currentStatus)) {
        throw new BadRequestException(`Order is already ${currentStatus.toLowerCase()} and cannot be modified`);
      }

      let nextStatus: OrderStatus = currentStatus;
      if (input.status !== undefined) {
        if (!Object.values(OrderStatus).includes(input.status as OrderStatus)) {
          throw new UnprocessableEntityException('Invalid order status');
        }
        nextStatus = input.status as OrderStatus;
      }

      const captainChanged = input.captainId !== undefined && (input.captainId || null) !== order.captainId;
      const newCaptainId = input.captainId !== undefined ? input.captainId || null : order.captainId;
      const cancelling = nextStatus === OrderStatus.CANCELLED && currentStatus !== OrderStatus.CANCELLED;
      const previousHolder = order.captainId;

      if (cancelling && order.status === OrderStatus.DELIVERED) {
        throw new BadRequestException('Delivered orders cannot be cancelled yet. Please contact support.');
      }

      // Reassign to a new captain (not cancelling): reserve commission on new captain.
      if (captainChanged && newCaptainId && !cancelling) {
        const captain = await tx.captainProfile.findUnique({ where: { userId: newCaptainId } });
        if (!captain || captain.status !== CaptainStatus.ACTIVE) throw new ForbiddenException('Captain is not approved');
        const now = new Date();
        const promoGrant = await tx.welcomeBonusGrant.findUnique({
          where: { captainId: newCaptainId },
          select: { id: true, promoEndsAt: true, promoCommissionPercent: true },
        });
        const pricing = await tx.pricingSettings.upsert({ where: { id: 'default' }, update: {}, create: {} });
        nextCommissionPercent = effectiveCommissionPercent(
          Number(pricing.commissionPercent),
          promoGrant,
          now,
        );
        nextCommission = new Prisma.Decimal(
          commissionForPrice(Number(order.price), nextCommissionPercent),
        );
        nextGrantId = isPromoActive(promoGrant, now) ? promoGrant?.id ?? null : null;
        const debit = await tx.wallet.updateMany({
          where: { userId: newCaptainId, balance: { gte: nextCommission } },
          data: { balance: { decrement: nextCommission } },
        });
        if (!debit.count) throw new UnprocessableEntityException('Captain wallet cannot cover the commission');
        await tx.walletTransaction.create({
          data: {
            userId: newCaptainId,
            orderId,
            type: WalletTransactionType.ORDER_COMMISSION,
            amount: nextCommission.negated(),
            note: 'Commission reserved on admin reassignment',
          },
        });
      }

      // Handle previous holder commission.
      if (previousHolder && (newCaptainId !== previousHolder || cancelling)) {
        const isReassign = captainChanged && newCaptainId && newCaptainId !== previousHolder;
        const isAdminCancelAssigned = cancelling && !isReassign
          && (currentStatus === OrderStatus.ACCEPTED || currentStatus === OrderStatus.ARRIVED_AT_PICKUP);

        if (isAdminCancelAssigned) {
          const pricing = await tx.pricingSettings.upsert({ where: { id: 'default' }, update: {}, create: {} });
          const delayHours = Number(pricing.commissionRefundDelayHours ?? 24);
          const dueAt = new Date(Date.now() + delayHours * 60 * 60 * 1000);
          const existing = await tx.commissionRefundCase.findUnique({
            where: { orderId_captainId_source: { orderId, captainId: previousHolder, source: CommissionRefundSource.ADMIN_CANCEL } },
          });
          if (!existing) {
            const commissionTx = await tx.walletTransaction.findFirst({
              where: { orderId, userId: previousHolder, type: WalletTransactionType.ORDER_COMMISSION },
              orderBy: { createdAt: 'desc' },
              select: { amount: true },
            });
            const amount = commissionTx ? new Prisma.Decimal(commissionTx.amount).abs() : previousCommission;
            try {
              await tx.commissionRefundCase.create({
                data: {
                  orderId,
                  captainId: previousHolder,
                  amount,
                  source: CommissionRefundSource.ADMIN_CANCEL,
                  status: CommissionRefundStatus.PENDING,
                  dueAt,
                },
              });
            } catch (e) {
              if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
            }
          }
        } else {
          // Immediate refund: reassign or unassign.
          await tx.wallet.update({ where: { userId: previousHolder }, data: { balance: { increment: previousCommission } } });
          await tx.walletTransaction.create({
            data: {
              userId: previousHolder,
              orderId,
              type: WalletTransactionType.COMMISSION_REFUND,
              amount: previousCommission,
              note: cancelling ? 'Commission refunded on admin cancellation' : 'Commission released on admin reassignment',
            },
          });
        }
      }

      const data: Prisma.OrderUpdateInput = {};
      if (captainChanged) {
        data.captain = newCaptainId ? { connect: { id: newCaptainId } } : { disconnect: true };
        if (input.status === undefined) {
          nextStatus = newCaptainId ? OrderStatus.ACCEPTED : OrderStatus.SEARCHING_CAPTAIN;
        }
        if (newCaptainId && !previousHolder) data.acceptedAt = new Date();
      }
      data.status = nextStatus;
      if (nextCommission) {
        data.commission = nextCommission;
        data.commissionPercentApplied = new Prisma.Decimal(nextCommissionPercent ?? 0);
        data.welcomeOfferGrantId = nextGrantId;
      }
      if (nextStatus === OrderStatus.DELIVERED && !order.deliveredAt) data.deliveredAt = new Date();
      if (nextStatus === OrderStatus.COMPLETED && !order.completedAt) data.completedAt = new Date();

      const updated = await tx.order.update({ where: { id: orderId }, data });

      // Admin completion follows the same accounting as the client/system
      // paths: a completed trip is counted and can qualify a referral.
      if (nextStatus === OrderStatus.COMPLETED && currentStatus !== OrderStatus.COMPLETED && newCaptainId) {
        const updatedCaptain = await tx.captainProfile.update({
          where: { userId: newCaptainId },
          data: { totalTrips: { increment: 1 } },
        });
        if (this.referrals) {
          await this.referrals.qualify(tx, {
            referredCaptainId: newCaptainId,
            totalTrips: updatedCaptain?.totalTrips ?? 0,
          });
        }
      }

      if (nextStatus !== order.status || captainChanged) {
        const notes: string[] = [];
        if (captainChanged) {
          notes.push(newCaptainId ? 'Captain reassigned by admin' : 'Captain unassigned by admin');
        }
        if (nextStatus !== order.status) notes.push('Status overridden by admin');
        await this.orderEvents.record(tx, {
          orderId,
          fromStatus: order.status,
          toStatus: nextStatus,
          actorId: adminId ?? null,
          actorRole: EventActor.ADMIN,
          note: notes.join('; '),
        });
      }

      // Post-commit side effects are done outside tx in original code? No, original did them inside try/catch.
      // Keep notification best-effort inside tx block context not possible; do after.
      // We'll return info for post-tx notifications.
      return { updated, previousHolder, cancelling, captainChanged, nextStatus, currentStatus, newCaptainId, orderRef: order.reference };
    }).then(async (result) => {
      const { updated, previousHolder, cancelling, captainChanged, nextStatus, currentStatus, newCaptainId, orderRef } = result;
      try {
        if (captainChanged || nextStatus !== currentStatus) {
          await this.notifications.create(
            updated.clientId,
            'تحديث من الدعم',
            `تم تحديث الطلب ${orderRef}: ${arabicAdminStatus(nextStatus)}${newCaptainId ? ' (تم تعيين مندوب)' : ''}.`,
            NotificationType.ORDER,
            { orderId },
          );
        }
      } catch {
        // non-critical
      }
      // Notify captain about delayed refund on admin cancel.
      if (cancelling && previousHolder && !captainChanged) {
        try {
          const pricing = await this.prisma.pricingSettings.upsert({ where: { id: 'default' }, update: {}, create: {} });
          const delayHours = Number(pricing.commissionRefundDelayHours ?? 24);
          const dueAt = new Date(Date.now() + delayHours * 60 * 60 * 1000);
          const dueText = delayHours > 0
            ? `سيتم استرداد العمولة في ${dueAt.toLocaleString('ar-EG')}.`
            : 'تم استرداد العمولة المحجوزة فورًا.';
          await this.notifications.create(
            previousHolder,
            'تم إلغاء الطلب من الدعم',
            `تم إلغاء الطلب ${orderRef} من قبل الدعم. ${dueText}`,
            NotificationType.ORDER,
            { orderId },
          );
        } catch {
          // non-critical
        }
      }
      return updated;
    });
  }

  advances(query: AdminAdvancesQueryDto) {
    const where: Prisma.CaptainAdvanceWhereInput = {};
    if (query.captainId) where.captainId = query.captainId;
    if (query.status) where.status = query.status as CaptainAdvanceStatus;
    return this.prisma.captainAdvance.findMany({
      where,
      take: query.take ?? 100,
      skip: query.skip ?? 0,
      orderBy: { createdAt: 'desc' },
      include: {
        captain: { select: { id: true, name: true, email: true } },
        createdByAdmin: { select: { id: true, name: true } },
        closedByAdmin: { select: { id: true, name: true } },
      },
    });
  }

  /**
   * Grants an advance (or settles one against the wallet).
   *
   * Limits come from PricingSettings via common/advance-limits — there is no
   * hardcoded amount anymore (the admin panel's manualCreditMaxAmount /
   * advanceMaxOpenTotal are the source of truth, with a far-away absolute
   * ceiling as a safety net only).
   *
   * Pass `externalTx` to run the whole body inside a caller's transaction
   * (used by advance-request approval, which must be atomic); without it the
   * body runs in its own transaction as before.
   */
  async createAdvance(
    captainId: string,
    input: CreateCaptainAdvanceDto,
    adminId: string,
    externalTx?: Prisma.TransactionClient,
  ) {
    const captain = await this.prisma.user.findUnique({ where: { id: captainId }, select: { id: true, role: true } });
    if (!captain || captain.role !== UserRole.CAPTAIN) throw new NotFoundException('Captain not found');

    const pricing = await this.prisma.pricingSettings.upsert({ where: { id: 'default' }, update: {}, create: {} });
    const amount = new Prisma.Decimal(input.amount);
    const kind = input.kind;
    const isSettlement = kind === CaptainAdvanceKind.SETTLEMENT;
    const perOpMax = perAdvanceMax(pricing);
    if (amount.lte(0)) throw new BadRequestException('Amount must be positive');
    if (amount.gt(perOpMax)) {
      throw new UnprocessableEntityException(`Amount exceeds manualCreditMaxAmount (${perOpMax.toFixed(2)})`);
    }

    const run = <T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
      externalTx ? fn(externalTx) : this.prisma.$transaction(fn);

    return run(async (tx) => {
      const existing = await tx.captainAdvance.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
      if (existing) {
        if (existing.captainId !== captainId || existing.kind !== input.kind || !new Prisma.Decimal(existing.amount).eq(amount)) {
          throw new ConflictException('idempotencyKey already used for a different advance request');
        }
        return existing;
      }

      if (!isSettlement) {
        const openTotal = await tx.captainAdvance.aggregate({
          where: { captainId, status: CaptainAdvanceStatus.OPEN },
          _sum: { remainingAmount: true },
        });
        const nextOpen = new Prisma.Decimal(openTotal._sum.remainingAmount ?? 0).plus(amount);
        const maxOpen = maxOpenTotal(pricing);
        if (nextOpen.gt(maxOpen)) {
          throw new UnprocessableEntityException(`Open advances total would exceed advanceMaxOpenTotal (${maxOpen.toFixed(2)})`);
        }
      }

      await tx.wallet.upsert({ where: { userId: captainId }, create: { userId: captainId, balance: 0 }, update: {} });

      if (isSettlement) {
        const debit = await tx.wallet.updateMany({
          where: { userId: captainId, balance: { gte: amount } },
          data: { balance: { decrement: amount } },
        });
        if (!debit.count) throw new UnprocessableEntityException('Captain wallet cannot cover settlement amount');
      } else {
        await tx.wallet.update({ where: { userId: captainId }, data: { balance: { increment: amount } } });
      }

      const advance = await tx.captainAdvance.create({
        data: {
          captainId,
          createdByAdminId: adminId,
          kind,
          status: isSettlement ? CaptainAdvanceStatus.CLOSED : CaptainAdvanceStatus.OPEN,
          amount,
          remainingAmount: isSettlement ? new Prisma.Decimal(0) : amount,
          currency: input.currency ?? 'EGP',
          reason: input.reason.trim(),
          idempotencyKey: input.idempotencyKey,
          closeNote: isSettlement ? 'Non-recoverable settlement' : null,
          closedAt: isSettlement ? new Date() : null,
          closedByAdminId: isSettlement ? adminId : null,
        },
      });

      await tx.walletTransaction.create({
        data: {
          userId: captainId,
          advanceId: advance.id,
          type: isSettlement ? WalletTransactionType.ADJUSTMENT : WalletTransactionType.ADVANCE,
          amount: isSettlement ? amount.negated() : amount,
          currency: advance.currency,
          note: isSettlement ? `Settlement (non-recoverable): ${advance.reason}` : `Manual advance: ${advance.reason}`,
        },
      });

      try {
        await this.notifications.create(
          captainId,
          isSettlement ? 'تم تسجيل تسوية على المحفظة' : 'تم إضافة رصيد يدوي مؤقت',
          isSettlement
            ? `تم خصم تسوية بمبلغ ${amount.toFixed(2)} ${advance.currency}. السبب: ${advance.reason}`
            : `تم إضافة سلفة بمبلغ ${amount.toFixed(2)} ${advance.currency}. سيتم خصمها تلقائيًا من الشحنات الناجحة. السبب: ${advance.reason}`,
          NotificationType.PAYMENT,
          { advanceId: advance.id, kind, amount: amount.toFixed(2) },
        );
      } catch {}

      return advance;
    });
  }

  async closeAdvance(advanceId: string, input: CloseCaptainAdvanceDto, adminId: string) {
    return this.prisma.$transaction(async (tx) => {
      const advance = await tx.captainAdvance.findUnique({ where: { id: advanceId } });
      if (!advance) throw new NotFoundException('Advance not found');
      if (advance.status !== CaptainAdvanceStatus.OPEN) return advance;
      return tx.captainAdvance.update({
        where: { id: advanceId },
        data: { status: CaptainAdvanceStatus.CLOSED, closeNote: input.note.trim(), closedAt: new Date(), closedByAdminId: adminId },
      });
    });
  }

  async advanceRequests(query: AdminAdvanceRequestsQueryDto) {
    const where: Prisma.AdvanceRequestWhereInput = {};
    if (query.captainId) where.captainId = query.captainId;
    if (query.status) where.status = query.status as AdvanceRequestStatus;
    const rows = await this.prisma.advanceRequest.findMany({
      where,
      take: query.take ?? 50,
      skip: query.skip ?? 0,
      orderBy: { createdAt: 'desc' },
      include: {
        captain: {
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
            wallet: { select: { balance: true } },
            advances: { where: { status: CaptainAdvanceStatus.OPEN }, select: { remainingAmount: true } },
            _count: {
              select: {
                captainOrders: {
                  where: { status: { in: [OrderStatus.DELIVERED, OrderStatus.COMPLETED] } },
                },
                topUps: { where: { status: TopUpStatus.SUCCEEDED } },
              },
            },
          },
        },
      },
    });
    // The admin list is self-contained: current balance + open advance debt
    // come from here, so the panel never needs a second request per captain.
    return rows.map((row) => {
      if (!row.captain) return { ...row, captain: null };
      const { wallet, advances, _count, ...captain } = row.captain;
      return {
        ...row,
        captain: {
          ...captain,
          walletBalance: wallet?.balance ?? 0,
          openAdvanceTotal: advances.reduce((sum, advance) => sum + Number(advance.remainingAmount), 0),
          completedTrips: _count?.captainOrders ?? 0,
          successfulTopUps: _count?.topUps ?? 0,
        },
      };
    });
  }

  /**
   * Approves a pending advance request atomically: reserve the request
   * (optimistic lock on status=PENDING) → re-check the limits → grant the
   * advance → link it back. Any failure rolls the whole transaction back, so
   * the request stays PENDING and can be retried or rejected later. A second,
   * concurrent approval loses the reserve step and never double-grants.
   */
  async approveAdvanceRequest(requestId: string, adminId: string, input: ApproveAdvanceRequestDto) {
    return this.prisma.$transaction(async (tx) => {
      const reserved = await tx.advanceRequest.updateMany({
        where: { id: requestId, status: AdvanceRequestStatus.PENDING },
        data: {
          status: AdvanceRequestStatus.APPROVED,
          reviewedByAdminId: adminId,
          adminNote: input.note?.trim() || null,
          reviewedAt: new Date(),
        },
      });
      if (!reserved.count) {
        const current = await tx.advanceRequest.findUnique({ where: { id: requestId } });
        if (!current) throw new NotFoundException('Advance request not found');
        throw new ConflictException(`Advance request is already ${current.status.toLowerCase()}`);
      }

      const request = await tx.advanceRequest.findUnique({ where: { id: requestId } });
      if (!request) throw new NotFoundException('Advance request not found');

      // createAdvance re-checks manualCreditMaxAmount / advanceMaxOpenTotal
      // against the current settings inside this same transaction.
      const advance = await this.createAdvance(
        request.captainId,
        {
          kind: CaptainAdvanceKind.ADVANCE,
          amount: new Prisma.Decimal(request.amount).toNumber(),
          reason: request.reason,
          idempotencyKey: `advreq_${request.id}`,
        },
        adminId,
        tx,
      );

      return tx.advanceRequest.update({
        where: { id: requestId },
        data: { advanceId: advance.id },
      });
    });
  }

  async rejectAdvanceRequest(requestId: string, adminId: string, input: RejectAdvanceRequestDto) {
    const request = await this.prisma.advanceRequest.findUnique({ where: { id: requestId } });
    if (!request) throw new NotFoundException('Advance request not found');
    if (request.status !== AdvanceRequestStatus.PENDING) {
      throw new ConflictException(`Advance request is already ${request.status.toLowerCase()}`);
    }

    const rejected = await this.prisma.advanceRequest.updateMany({
      where: { id: requestId, status: AdvanceRequestStatus.PENDING },
      data: {
        status: AdvanceRequestStatus.REJECTED,
        reviewedByAdminId: adminId,
        adminNote: input.reason.trim(),
        reviewedAt: new Date(),
      },
    });
    if (!rejected.count) throw new ConflictException('Advance request is no longer pending');

    try {
      await this.notifications.create(
        request.captainId,
        'تم رفض طلب السلفة',
        `تم رفض طلب سلفة بمبلغ ${new Prisma.Decimal(request.amount).toFixed(2)} ${request.currency}. السبب: ${input.reason.trim()}`,
        NotificationType.PAYMENT,
        { requestId, amount: new Prisma.Decimal(request.amount).toFixed(2) },
      );
    } catch {}

    return this.prisma.advanceRequest.findUnique({ where: { id: requestId } });
  }

  async commissionRefunds(query: AdminCommissionRefundsQueryDto) {
    const where: Prisma.CommissionRefundCaseWhereInput = {};
    if (query.status) where.status = query.status;
    if (query.captainId) where.captainId = query.captainId;
    if (query.orderId) where.orderId = query.orderId;
    return this.prisma.commissionRefundCase.findMany({
      where,
      take: query.take ?? 100,
      skip: query.skip ?? 0,
      orderBy: { createdAt: 'desc' },
      include: {
        captain: { select: { id: true, name: true, email: true } },
        order: { select: { id: true, reference: true, status: true } },
        walletTransaction: { select: { id: true, amount: true, createdAt: true } },
      },
    });
  }

  async refundCommissionRefundCaseNow(id: string, adminId: string) {
    const refundCase = await this.prisma.commissionRefundCase.findUnique({
      where: { id },
      include: { order: { select: { id: true, reference: true, status: true, captainId: true } } },
    });
    if (!refundCase) throw new NotFoundException('Commission refund case not found');
    if (refundCase.status === CommissionRefundStatus.REFUNDED) return refundCase;
    if (refundCase.status === CommissionRefundStatus.CANCELLED) {
      throw new ConflictException('Commission refund case is cancelled');
    }
    const isRelease = refundCase.source === CommissionRefundSource.CAPTAIN_RELEASE;
    if (!refundCase.order) throw new NotFoundException('Order not found');
    if (!isRelease && refundCase.order.status !== OrderStatus.CANCELLED) {
      throw new ConflictException('Order is not cancelled; cannot refund commission');
    }
    if (isRelease && refundCase.order.captainId === refundCase.captainId) {
      throw new ConflictException('Captain is currently assigned to this order; cannot refund release case');
    }

    return this.prisma.$transaction(async (tx) => {
      const current = await tx.commissionRefundCase.findUnique({
        where: { id },
        select: { status: true, walletTransactionId: true, captainId: true, orderId: true, amount: true, currency: true },
      });
      if (!current) throw new NotFoundException('Commission refund case not found');
      if (current.status === CommissionRefundStatus.REFUNDED && current.walletTransactionId) {
        return tx.commissionRefundCase.findUnique({ where: { id } });
      }

      // Claim: only PENDING/FAILED/PROCESSING can be processed now by admin, but be careful with scheduler race.
      const claimed = await tx.commissionRefundCase.updateMany({
        where: { id, status: { in: [CommissionRefundStatus.PENDING, CommissionRefundStatus.FAILED, CommissionRefundStatus.PROCESSING] } },
        data: { status: CommissionRefundStatus.PROCESSING },
      });
      if (!claimed.count) {
        const latest = await tx.commissionRefundCase.findUnique({ where: { id } });
        if (latest?.status === CommissionRefundStatus.REFUNDED) return latest;
        throw new ConflictException('Commission refund case cannot be processed in its current state');
      }

      // Idempotency by existing walletTransactionId.
      const afterClaim = await tx.commissionRefundCase.findUnique({ where: { id }, select: { walletTransactionId: true } });
      if (afterClaim?.walletTransactionId) {
        await tx.commissionRefundCase.update({
          where: { id },
          data: { status: CommissionRefundStatus.REFUNDED, processedAt: new Date() },
        });
        return tx.commissionRefundCase.findUnique({ where: { id } });
      }

      const order = await tx.order.findUnique({ where: { id: current.orderId }, select: { status: true, reference: true, captainId: true } });
      const release = refundCase.source === CommissionRefundSource.CAPTAIN_RELEASE;
      if (!order) {
        await tx.commissionRefundCase.update({ where: { id }, data: { status: CommissionRefundStatus.CANCELLED } });
        throw new ConflictException('Order not found; cannot refund commission');
      }
      if (!release && order.status !== OrderStatus.CANCELLED) {
        await tx.commissionRefundCase.update({ where: { id }, data: { status: CommissionRefundStatus.CANCELLED } });
        throw new ConflictException('Order is not cancelled; cannot refund commission');
      }
      if (release && order.captainId === current.captainId) {
        await tx.commissionRefundCase.update({ where: { id }, data: { status: CommissionRefundStatus.CANCELLED } });
        throw new ConflictException('Captain is currently assigned to this order; cannot refund release case');
      }

      const amount = new Prisma.Decimal(current.amount);
      await tx.wallet.update({
        where: { userId: current.captainId },
        data: { balance: { increment: amount } },
      });
      const walletTransaction = await tx.walletTransaction.create({
        data: {
          userId: current.captainId,
          orderId: current.orderId,
          type: WalletTransactionType.COMMISSION_REFUND,
          amount,
          currency: current.currency ?? 'EGP',
          note: `Commission refunded by admin for order ${order.reference}`,
        },
      });
      const updated = await tx.commissionRefundCase.update({
        where: { id },
        data: {
          status: CommissionRefundStatus.REFUNDED,
          processedAt: new Date(),
          walletTransactionId: walletTransaction.id,
        },
      });

      return updated;
    }).then(async (updated) => {
      if (updated) {
        try {
          await this.notifications.create(
            updated.captainId,
            'تم استرداد العمولة',
            `تم استرداد عمولة الطلب من قبل الدعم.`,
            NotificationType.PAYMENT,
            { commissionRefundCaseId: id, orderId: updated.orderId },
          );
        } catch {}
      }
      return updated;
    });
  }

  async cancelCommissionRefundCase(id: string, adminId: string) {
    const refundCase = await this.prisma.commissionRefundCase.findUnique({ where: { id } });
    if (!refundCase) throw new NotFoundException('Commission refund case not found');
    if (refundCase.status === CommissionRefundStatus.REFUNDED) {
      throw new ConflictException('Refunded case cannot be cancelled');
    }
    if (refundCase.status === CommissionRefundStatus.CANCELLED) return refundCase;

    return this.prisma.commissionRefundCase.update({
      where: { id },
      data: {
        status: CommissionRefundStatus.CANCELLED,
        cancelledByAdminId: adminId,
      },
    });
  }
}

function arabicAdminStatus(status: OrderStatus) {
  switch (status) {
    case OrderStatus.PENDING: return 'قيد الانتظار';
    case OrderStatus.SEARCHING_CAPTAIN: return 'جاري البحث عن مندوب';
    case OrderStatus.ACCEPTED: return 'تم قبول الطلب';
    case OrderStatus.ARRIVED_AT_PICKUP: return 'وصل المندوب إلى موقع الاستلام';
    case OrderStatus.PICKED_UP: return 'تم استلام الشحنة';
    case OrderStatus.ON_THE_WAY: return 'الشحنة في الطريق';
    case OrderStatus.DELIVERED: return 'تم التسليم';
    case OrderStatus.COMPLETED: return 'اكتمل الطلب';
    case OrderStatus.CANCELLED: return 'ملغي';
    default: return status;
  }
}
