import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ConflictException,
  ServiceUnavailableException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CaptainAdvanceStatus, CaptainStatus, NotificationType, Prisma, TopUpStatus, WalletTransactionType } from '@prisma/client';
import { randomUUID } from 'crypto';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { KashierClient } from './kashier.client';
import { resolvePaymentReturnUrl } from './payment-return-url';
import { computeTopUpCharge } from './topup-pricing';
import { AdminTopUpsQueryDto } from './dto/admin-topups-query.dto';

/** Sessions older than this with no final event are swept to EXPIRED. */
const TOPUP_EXPIRY_MINUTES = 60;

/**
 * A still-PENDING top-up for the same captain and net amount created within
 * this window is reused instead of creating a second row (and a second
 * Kashier session). This is the server-side guard against rapid double taps
 * and client retries; the Kashier order reference stays globally unique.
 */
const TOPUP_REUSE_WINDOW_MINUTES = 3;

/**
 * Kashier money unit: MAJOR units as decimals (e.g. webhook `amount: 50`
 * means 50.00 EGP), proven by a live reconciliation lookup of a real
 * sandbox payment (order amount 50 / pay-transaction amount 50, both EGP).
 * Evidence: docs/KASHIER_DIAGNOSIS.md ("الدليل 2"). See also the amounts in
 * https://developers.kashier.io/docs/accept-payments/order-reconciliation
 * (e.g. `"amount": 11179.51`) vs session creation (`"amount": "100.00"` in
 * https://developers.kashier.io/docs/accept-payments/payment-sessions).
 * Both sides are normalized to exactly 2 decimals and compared with zero
 * tolerance — never floats, never minor/major guessing.
 */
function normalizeAmount(value: unknown): string | null {
  try {
    if (value === null || value === undefined || value === '') return null;
    return new Prisma.Decimal(String(value)).toFixed(2);
  } catch {
    return null;
  }
}

/** Only this failure reason is eligible for governed reprocessing (see below). */
const MISMATCH_REASON = 'Amount or currency mismatch';
/** A failed confirmation inquiry with this reason may be retried by reconciliation (see below). */
const UNCONFIRMED_REASON = 'Transaction not confirmed successful';

/**
 * Stored-status vocabulary for Kashier transactions.
 * - SUCCESS: terminal success.
 * - FAILURE: terminal failure.
 * - PENDING / UNKNOWN / anything else: intermediate — leave the TopUp alone.
 * Docs: https://developers.kashier.io/docs/accept-payments/transactions#transaction-statuses
 * (details endpoint + webhooks report the stored status; the list projection
 * vocabulary Approved/Rejected/Unknown/Expired/Pending is display-only and is
 * never used for money decisions here.)
 */
export function classifyStoredStatus(status: string | null): 'success' | 'failure' | 'intermediate' {
  const normalized = (status ?? '').toUpperCase();
  if (normalized === 'SUCCESS') return 'success';
  if (normalized === 'FAILURE') return 'failure';
  return 'intermediate';
}

/** Prisma error code, or 'none' — never the error message (may echo internals). */
function errorCode(error: unknown): string {
  const code = (error as { code?: unknown })?.code;
  return typeof code === 'string' && code ? code : 'none';
}

/** Prisma unique-target (column/index name), or 'none'. */
function errorTarget(error: unknown): string {
  const target = (error as { meta?: { target?: unknown } })?.meta?.target;
  if (Array.isArray(target)) return target.map(String).join(',') || 'none';
  if (typeof target === 'string' && target) return target;
  return 'none';
}

/**
 * Only a unique violation on TopUp.providerTransactionId means "this Kashier
 * transaction was already credited". Any other P2002 (for example a wallet
 * ledger constraint) must be surfaced, not mistaken for a replay.
 */
function isProviderTransactionDuplicate(error: unknown): boolean {
  return errorCode(error) === 'P2002' && errorTarget(error).includes('providerTransactionId');
}

@Injectable()
export class TopUpsService {
  private readonly logger = new Logger(TopUpsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly kashier: KashierClient,
    private readonly notifications: NotificationsService,
  ) {}

  private async expireStale(now: Date = new Date()) {
    const cutoff = new Date(now.getTime() - TOPUP_EXPIRY_MINUTES * 60_000);
    await this.prisma.topUp.updateMany({
      where: { status: TopUpStatus.PENDING, createdAt: { lt: cutoff } },
      data: { status: TopUpStatus.EXPIRED, failureReason: 'Session expired' },
    });
  }

  async createTopUp(userId: string, amount: number, returnOrigin?: string) {
    const profile = await this.prisma.captainProfile.findUnique({ where: { userId } });
    if (!profile || profile.status !== CaptainStatus.ACTIVE) {
      throw new ForbiddenException('Only approved captains can top up');
    }
    const pricing = await this.prisma.pricingSettings.upsert({ where: { id: 'default' }, update: {}, create: {} });
    const min = Number(pricing.minTopUpAmount);
    const max = Number(pricing.maxTopUpAmount);
    // Limits apply to the credited amount (net wallet addition), as before.
    if (!Number.isFinite(amount) || amount < min || amount > max) {
      throw new UnprocessableEntityException(`Amount must be between ${min} and ${max} EGP`);
    }
    await this.expireStale();
    // Gross-up snapshot: later admin edits to the fee settings never rewrite
    // the history of an existing TopUp — the webhook compares and credits
    // strictly from these stored values.
    const quote = computeTopUpCharge(amount, pricing.paymentFeePercent, pricing.paymentFeeFixed);
    // Server-side idempotency: if this captain already has a recent PENDING
    // top-up for the same net amount with a live checkout URL, hand it back
    // instead of creating a duplicate row and a duplicate Kashier session.
    const reusable = await this.prisma.topUp.findFirst({
      where: {
        userId,
        status: TopUpStatus.PENDING,
        creditAmount: quote.credit,
        checkoutUrl: { not: null },
        createdAt: { gt: new Date(Date.now() - TOPUP_REUSE_WINDOW_MINUTES * 60_000) },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (reusable) {
      return {
        topUpId: reusable.id,
        checkoutUrl: reusable.checkoutUrl as string,
        creditAmount: reusable.creditAmount.toNumber(),
        chargeAmount: reusable.chargeAmount.toNumber(),
        feeAmount: reusable.feeAmount.toNumber(),
      };
    }
    const redirectUrl = resolvePaymentReturnUrl({
      origin: returnOrigin,
      clientOrigin: process.env.CLIENT_ORIGIN,
      configuredRedirectUrl: this.kashier.redirectUrl,
    });
    if (!redirectUrl) {
      throw new ServiceUnavailableException('A valid HTTP(S) payment return URL is not configured');
    }
    // Unstructured, unguessable merchant reference (Kashier rejects duplicates).
    const providerOrderRef = `topup_${randomUUID().replace(/-/g, '')}`;
    const topUp = await this.prisma.topUp.create({
      data: {
        userId,
        amount,
        creditAmount: quote.credit,
        chargeAmount: quote.charge,
        feeAmount: quote.fee,
        feePercent: pricing.paymentFeePercent,
        feeFixed: pricing.paymentFeeFixed,
        currency: 'EGP',
        providerOrderRef,
      },
    });
    try {
      // Kashier requires a customer object on session creation.
      const account = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
      // Return the payer to the app origin that started the checkout (or the
      // configured app origin), never to an ephemeral tunnel host.
      const session = await this.kashier.createSession({
        amount: quote.charge.toFixed(2),
        currency: 'EGP',
        orderRef: providerOrderRef,
        description: `Wallet top-up ${providerOrderRef}`,
        redirectUrl,
        customer: { email: account?.email, reference: userId },
      });
      await this.prisma.topUp.update({
        where: { id: topUp.id },
        data: { providerSessionId: session.sessionId, checkoutUrl: session.checkoutUrl },
      });
      return {
        topUpId: topUp.id,
        checkoutUrl: session.checkoutUrl,
        creditAmount: quote.credit.toNumber(),
        chargeAmount: quote.charge.toNumber(),
        feeAmount: quote.fee.toNumber(),
      };
    } catch {
      await this.prisma.topUp.update({
        where: { id: topUp.id },
        data: { status: TopUpStatus.FAILED, failureReason: 'Payment provider is temporarily unavailable' },
      });
      throw new ServiceUnavailableException('Payment provider is temporarily unavailable. Please try again.');
    }
  }

  listTopUps(userId: string, take = 50, skip = 0) {
    return this.prisma.topUp.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(take, 100),
      skip: Math.max(skip, 0),
    });
  }

  async getTopUp(userId: string, id: string) {
    const topUp = await this.prisma.topUp.findUnique({ where: { id } });
    if (!topUp || topUp.userId !== userId) throw new ForbiddenException();
    return topUp;
  }

  async simulateDevelopmentSuccess(userId: string, id: string) {
    if (process.env.NODE_ENV !== 'development') {
      throw new ForbiddenException('Development top-up simulation is disabled');
    }
    const topUp = await this.prisma.topUp.findUnique({ where: { id } });
    if (!topUp || topUp.userId !== userId) throw new ForbiddenException();
    if (topUp.status === TopUpStatus.SUCCEEDED) {
      return { status: topUp.status, credited: false };
    }
    if (topUp.status !== TopUpStatus.PENDING) {
      throw new ConflictException('Only pending top-ups can be simulated');
    }

    const outcome = await this.prisma.$transaction((tx: Prisma.TransactionClient) =>
      this.claimAndCredit(tx, topUp, `development_${topUp.id}`),
    );
    if (outcome === 'duplicate') {
      const current = await this.prisma.topUp.findUnique({ where: { id } });
      return { status: current?.status ?? topUp.status, credited: false };
    }
    return { status: TopUpStatus.SUCCEEDED, credited: true };
  }

  adminTopUps(query: AdminTopUpsQueryDto) {
    const where: Prisma.TopUpWhereInput = {};
    if (query.status) where.status = query.status as TopUpStatus;
    if (query.userId) where.userId = query.userId;
    return this.prisma.topUp.findMany({
      where,
      take: query.take ?? 100,
      skip: query.skip ?? 0,
      orderBy: { createdAt: 'desc' },
      include: { user: { select: { id: true, name: true, email: true } } },
    });
  }

  /**
   * Kashier webhook handler. Always returns 200 ({ acknowledged: true }) after
   * a valid signature — including unknown refs and replays — and 401 before
   * any processing when the signature is invalid.
   * Every branch logs ref + outcome (+ status when known). Logs never carry
   * keys, signatures, or card data.
   * Docs: https://developers.kashier.io/docs/webhooks#step-3-respond-to-events
   */
  async handleWebhook(headerSignature: string | undefined, body: any): Promise<{ acknowledged: boolean }> {
    const data = body?.data as Record<string, unknown> | undefined;
    if (!data || typeof data !== 'object' || !this.kashier.verifyWebhook(data, headerSignature)) {
      this.logger.warn('kashier webhook invalid-signature');
      // Generic HTTP 401: no explanation of which check failed reaches the caller.
      throw new UnauthorizedException();
    }
    const ref = typeof data.merchantOrderId === 'string' ? data.merchantOrderId : null;
    if (!ref) {
      this.logger.warn('kashier webhook unknown (missing merchantOrderId)');
      return { acknowledged: true };
    }
    const topUp = await this.prisma.topUp.findUnique({ where: { providerOrderRef: ref } });
    if (!topUp) {
      this.logger.warn(`kashier webhook unknown ref=${ref}`);
      return { acknowledged: true };
    }
    const log = (outcome: string, extra = '') =>
      this.logger.log(`kashier webhook ${outcome} ref=${ref} status=${topUp.status}${extra}`);
    // Idempotency + governed reprocessing: PENDING and late EXPIRED proceed;
    // SUCCEEDED and terminal FAILED stay untouched — EXCEPT a FAILED whose
    // recorded reason is exactly the (now fixed) units mismatch or an
    // unconfirmed inquiry (see reconcilePendingBatch). A FAILED for any other
    // reason (real payment failure) is final and never reprocessed:
    // only a fresh successful payment event for the same reference could move
    // money, and re-crediting a genuinely failed payment would be wrong.
    const reprocessable =
      topUp.status === TopUpStatus.PENDING ||
      topUp.status === TopUpStatus.EXPIRED ||
      (topUp.status === TopUpStatus.FAILED &&
        (topUp.failureReason === MISMATCH_REASON || topUp.failureReason === UNCONFIRMED_REASON));
    if (!reprocessable) {
      log('duplicate');
      return { acknowledged: true };
    }
    const expectedAmount = normalizeAmount(topUp.chargeAmount);
    const gotAmount = normalizeAmount(data.amount);
    if (!expectedAmount || !gotAmount || gotAmount !== expectedAmount || data.currency !== topUp.currency) {
      await this.prisma.topUp.update({
        where: { id: topUp.id },
        data: { status: TopUpStatus.FAILED, failureReason: MISMATCH_REASON },
      });
      log(`mismatch expected=${expectedAmount ?? '?'} got=${String(data.amount)}`);
      return { acknowledged: true };
    }
    const webhookStatus = String((data as Record<string, unknown>).status ?? '').toUpperCase();
    if (webhookStatus !== 'SUCCESS') {
      // PENDING webhooks are intermediate: leave the TopUp alone, the final
      // event will follow. Anything else is terminal failure.
      // Docs: https://developers.kashier.io/docs/webhooks#events
      if (webhookStatus === 'PENDING') {
        log('not-pending');
        return { acknowledged: true };
      }
      await this.prisma.topUp.update({
        where: { id: topUp.id },
        data: { status: TopUpStatus.FAILED, failureReason: `Kashier reported ${webhookStatus || 'unknown'}` },
      });
      log('failed-payment');
      return { acknowledged: true };
    }
    // Never trust the push alone: confirm the stored transaction status with
    // Kashier before moving money. Unreachable verifier = fail closed: the
    // TopUp is left untouched and we still answer 200. Note this does NOT
    // guarantee Kashier retries (a 200 counts as delivered) — the row simply
    // waits for the next event or the periodic reconciler.
    // Docs: https://developers.kashier.io/docs/accept-payments/transactions#get-transaction-details
    const transactionId = (data as Record<string, unknown>).transactionId;
    if (typeof transactionId !== 'string' || !transactionId) {
      await this.prisma.topUp.update({
        where: { id: topUp.id },
        data: { status: TopUpStatus.FAILED, failureReason: 'Missing transaction reference' },
      });
      log('failed-payment');
      return { acknowledged: true };
    }
    let confirmed: { status: string | null };
    try {
      confirmed = await this.kashier.getTransactionStatus(transactionId);
    } catch (error) {
      const http = (error as { httpStatus?: number })?.httpStatus;
      log('not-pending', ` inquiry-unreachable${http ? ` http=${http}` : ''}`);
      return { acknowledged: true };
    }
    // Intermediate inquiry results (PENDING / UNKNOWN / unrecognized) leave
    // the TopUp untouched to await the final event; only a documented
    // terminal FAILURE is recorded. See classifyStoredStatus.
    const verdict = classifyStoredStatus(confirmed.status);
    if (verdict === 'intermediate') {
      log('pending-inquiry', ` reported=${confirmed.status ?? 'none'}`);
      return { acknowledged: true };
    }
    if (verdict !== 'success') {
      await this.prisma.topUp.update({
        where: { id: topUp.id },
        data: { status: TopUpStatus.FAILED, failureReason: UNCONFIRMED_REASON },
      });
      log('failed-payment', ` inquiry=${confirmed.status}`);
      return { acknowledged: true };
    }
    // A credit from PENDING is a first charge; from EXPIRED or an eligible
    // FAILED it is a governed reprocessing of money that verifiably arrived.
    const outcome = topUp.status === TopUpStatus.PENDING ? 'charged' : 'reprocessed';
    try {
      const result = await this.prisma.$transaction((tx: Prisma.TransactionClient) => this.claimAndCredit(tx, topUp, transactionId));
      log(result);
    } catch (error) {
      // providerTransactionId is unique: a replay across references cannot
      // credit twice — treat as already processed. Every other unique
      // violation (e.g. a ledger constraint) is a real failure: log its
      // code/target and surface it so the caller retries.
      if (isProviderTransactionDuplicate(error)) {
        log('duplicate');
        return { acknowledged: true };
      }
      this.logCreditFailure('webhook', ref, error);
      throw error;
    }
    return { acknowledged: true };
  }

  private logCreditFailure(scope: string, ref: string, error: unknown) {
    this.logger.error(
      `kashier ${scope} credit-failed ref=${ref} code=${errorCode(error)} target=${errorTarget(error)}`,
    );
  }

  /**
   * The single atomic credit path, shared verbatim by the webhook handler and
   * the periodic reconciler: conditional claim (exactly one concurrent winner)
   * + wallet increment of the NET credit + one unique TOP_UP ledger row.
   * Returns the outcome for logging ('charged' | 'reprocessed' | 'duplicate').
   */
  private async claimAndCredit(
    tx: Prisma.TransactionClient,
    topUp: {
      id: string;
      userId: string;
      status: TopUpStatus;
      creditAmount: Prisma.Decimal;
      currency: string;
      providerOrderRef: string;
    },
    transactionId: string,
  ): Promise<'charged' | 'reprocessed' | 'duplicate'> {
    // A FAILED row can only be claimed with its exact eligible reason, so a
    // FAILED for any other cause stays final even under replay or reconcile.
    const claimed = await tx.topUp.updateMany({
      where: {
        id: topUp.id,
        OR: [
          { status: { in: [TopUpStatus.PENDING, TopUpStatus.EXPIRED] } },
          { status: TopUpStatus.FAILED, failureReason: MISMATCH_REASON },
          { status: TopUpStatus.FAILED, failureReason: UNCONFIRMED_REASON },
        ],
      },
      data: { status: TopUpStatus.SUCCEEDED, paidAt: new Date(), providerTransactionId: transactionId },
    });
    if (!claimed.count) return 'duplicate';
    // Only the net credit reaches the wallet — the fee stays with Kashier.
    await tx.wallet.update({ where: { userId: topUp.userId }, data: { balance: { increment: topUp.creditAmount } } });
    await tx.walletTransaction.create({
      data: {
        userId: topUp.userId,
        topUpId: topUp.id,
        type: WalletTransactionType.TOP_UP,
        amount: topUp.creditAmount,
        currency: topUp.currency,
        note: `Wallet top-up ${topUp.providerOrderRef} confirmed (net ${topUp.creditAmount} after fees)`,
      },
    });
    await this.applyAdvanceRecoveries(tx, {
      id: topUp.id,
      userId: topUp.userId,
      creditAmount: topUp.creditAmount,
      currency: topUp.currency,
    });
    return topUp.status === TopUpStatus.PENDING ? 'charged' : 'reprocessed';
  }

  /**
   * Periodic reconciliation (driven every 60s by TopupsScheduler, never
   * overlapping): expires stale PENDING rows, then re-checks PENDING rows
   * older than 30s, plus EXPIRED/UNCONFIRMED-failed rows younger than 7 days,
   * against Kashier's order lookup. At most 20 rows per cycle.
   * A row is credited only through claimAndCredit — the same conditional,
   * single-winner, unique-ledger path the webhook uses — so a webhook racing
   * this job cannot double-credit. Money moves only after Kashier confirms a
   * SUCCESS pay transaction with the exact stored amount and currency.
   */
  async reconcilePendingBatch(now: Date = new Date()): Promise<{ checked: number; charged: number }> {
    await this.expireStale(now);
    const sixtyMinutesAgo = new Date(now.getTime() - 60 * 60_000);
    const thirtySecondsAgo = new Date(now.getTime() - 30_000);
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60_000);
    const rows = await this.prisma.topUp.findMany({
      where: {
        OR: [
          { status: TopUpStatus.PENDING, createdAt: { gt: sixtyMinutesAgo, lt: thirtySecondsAgo } },
          { status: TopUpStatus.EXPIRED, createdAt: { gt: sevenDaysAgo } },
          { status: TopUpStatus.FAILED, failureReason: UNCONFIRMED_REASON, createdAt: { gt: sevenDaysAgo } },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    // Live PENDING rows must never be starved by the 7-day EXPIRED sweep, so
    // prioritise them within the bounded batch (Array#sort is stable in Node).
    const candidates = rows
      .sort(
        (a, b) =>
          Number(a.status !== TopUpStatus.PENDING) - Number(b.status !== TopUpStatus.PENDING),
      )
      .slice(0, 20);
    let charged = 0;
    for (const topUp of candidates) {
      const result = await this.reconcileTopUpRow(topUp, 'scheduler');
      if (result === 'charged' || result === 'reprocessed') charged += 1;
    }
    return { checked: candidates.length, charged };
  }

  async reconcileTopUpByAdmin(topUpId: string, adminId: string) {
    const topUp = await this.prisma.topUp.findUnique({ where: { id: topUpId } });
    if (!topUp) throw new NotFoundException('Top-up not found');
    const result = await this.reconcileTopUpRow(topUp, 'admin', adminId);
    const current = await this.prisma.topUp.findUnique({
      where: { id: topUpId },
      include: { user: { select: { id: true, name: true, email: true } } },
    });
    return { result, topUp: current };
  }

  private async reconcileTopUpRow(
    topUp: {
      id: string;
      userId: string;
      status: TopUpStatus;
      creditAmount: Prisma.Decimal;
      chargeAmount: Prisma.Decimal;
      currency: string;
      providerOrderRef: string;
      failureReason: string | null;
    },
    source: 'scheduler' | 'admin',
    actorId?: string,
  ): Promise<'charged' | 'reprocessed' | 'duplicate' | 'not-eligible' | 'pending' | 'failed' | 'mismatch' | 'lookup-failed' | 'credit-failed'> {
    const reprocessable =
      topUp.status === TopUpStatus.PENDING ||
      topUp.status === TopUpStatus.EXPIRED ||
      (topUp.status === TopUpStatus.FAILED &&
        (topUp.failureReason === MISMATCH_REASON || topUp.failureReason === UNCONFIRMED_REASON));
    if (!reprocessable) {
      if (source === 'admin') {
        this.logger.warn(`kashier admin reconcile not-eligible ref=${topUp.providerOrderRef} admin=${actorId ?? 'unknown'}`);
      }
      return 'not-eligible';
    }
    let lookup: Awaited<ReturnType<KashierClient['getOrderByMerchantRef']>>;
    try {
      lookup = await this.kashier.getOrderByMerchantRef(topUp.providerOrderRef);
    } catch {
      this.logger.warn(
        `kashier ${source} reconcile lookup-failed ref=${topUp.providerOrderRef} status=${topUp.status}`,
      );
      return 'lookup-failed';
    }
    if (!lookup.found) return 'pending';
    try {
      const success = lookup.payTransactions.find((txn) => classifyStoredStatus(txn.status) === 'success');
      if (success) {
        const expected = normalizeAmount(topUp.chargeAmount);
        const got = normalizeAmount(success.amount);
        if (!expected || !got || got !== expected || success.currency !== topUp.currency) {
          await this.prisma.topUp.update({
            where: { id: topUp.id },
            data: { status: TopUpStatus.FAILED, failureReason: MISMATCH_REASON },
          });
          this.logger.warn(`kashier reconcile mismatch ref=${topUp.providerOrderRef} status=${topUp.status}`);
          return 'mismatch';
        }
        const outcome = await this.prisma.$transaction((tx: Prisma.TransactionClient) => this.claimAndCredit(tx, topUp, success.transactionId));
        this.logger.log(`kashier ${source} reconcile ${outcome} ref=${topUp.providerOrderRef} status=${topUp.status}${actorId ? ` admin=${actorId}` : ''}`);
        return outcome;
      }
      const failed = lookup.payTransactions.find((txn) => classifyStoredStatus(txn.status) === 'failure');
      if (failed) {
        await this.prisma.topUp.update({
          where: { id: topUp.id },
          data: { status: TopUpStatus.FAILED, failureReason: `Kashier reported ${failed.status}` },
        });
        this.logger.warn(`kashier reconcile failed-payment ref=${topUp.providerOrderRef} status=${topUp.status}`);
        return 'failed';
      }
      return 'pending';
    } catch (error) {
      if (isProviderTransactionDuplicate(error)) {
        this.logger.warn(
          `kashier ${source} reconcile duplicate ref=${topUp.providerOrderRef} status=${topUp.status}`,
        );
        return 'duplicate';
      }
      this.logCreditFailure(`${source} reconcile`, topUp.providerOrderRef, error);
      return 'credit-failed';
    }
  }

  private async applyAdvanceRecoveries(
    tx: Prisma.TransactionClient,
    topUp: { id: string; userId: string; creditAmount: Prisma.Decimal; currency: string },
  ) {
    const advances = await tx.captainAdvance.findMany({
      where: { captainId: topUp.userId, status: CaptainAdvanceStatus.OPEN, remainingAmount: { gt: 0 } },
      orderBy: { createdAt: 'asc' },
    });
    if (advances.length === 0) return;

    const wallet = await tx.wallet.findUnique({ where: { userId: topUp.userId }, select: { balance: true } });
    // Locked MVP rule: repay at most min(top-up credit, outstanding debt).
    // Never touch the captain's pre-existing wallet balance during recovery.
    const credit = new Prisma.Decimal(topUp.creditAmount);
    const balance = new Prisma.Decimal(wallet?.balance ?? 0);
    let available = credit.lt(balance) ? credit : balance;
    if (available.lte(0)) return;

    for (const advance of advances) {
      if (available.lte(0)) break;
      const remaining = new Prisma.Decimal(advance.remainingAmount);
      if (remaining.lte(0)) continue;
      const recoveryAmount = Prisma.Decimal.min(remaining, available);
      if (recoveryAmount.lte(0)) continue;

      const inserted = await tx.advanceRecovery.createMany({
        data: [{ advanceId: advance.id, topUpId: topUp.id, amount: recoveryAmount }],
        skipDuplicates: true,
      });
      if (!inserted.count) continue;

      const debit = await tx.wallet.updateMany({
        where: { userId: topUp.userId, balance: { gte: recoveryAmount } },
        data: { balance: { decrement: recoveryAmount } },
      });
      if (!debit.count) {
        throw new ConflictException('Wallet balance changed during advance recovery');
      }

      await tx.walletTransaction.create({
        data: {
          userId: topUp.userId,
          advanceId: advance.id,
          type: WalletTransactionType.ADVANCE_RECOVERY,
          amount: recoveryAmount.negated(),
          currency: topUp.currency,
          // Deliberately NOT linked through topUpId: WalletTransaction.topUpId
          // is UNIQUE for the one TOP_UP credit row. Recovery rows are linked
          // to their top-up through AdvanceRecovery (advanceId, topUpId).
          note: `Automatic advance recovery from top-up ${topUp.id}`,
        },
      });

      const nextRemaining = remaining.minus(recoveryAmount);
      await tx.captainAdvance.update({
        where: { id: advance.id },
        data: {
          remainingAmount: nextRemaining,
          status: nextRemaining.lte(0) ? CaptainAdvanceStatus.RECOVERED : CaptainAdvanceStatus.OPEN,
          recoveredAt: nextRemaining.lte(0) ? new Date() : null,
        },
      });

      available = available.minus(recoveryAmount);
      try {
        await this.notifications.create(
          topUp.userId,
          nextRemaining.lte(0) ? 'تم استرداد السلفة' : 'تم خصم جزء من السلفة',
          nextRemaining.lte(0)
            ? `تم استرداد السلفة بالكامل (${recoveryAmount.toFixed(2)} ${topUp.currency}) من شحن محفظتك.`
            : `تم خصم ${recoveryAmount.toFixed(2)} ${topUp.currency} من شحن محفظتك لسداد السلفة. المتبقي ${nextRemaining.toFixed(2)} ${topUp.currency}.`,
          NotificationType.PAYMENT,
          { topUpId: topUp.id, advanceId: advance.id, amount: recoveryAmount.toFixed(2), remaining: nextRemaining.toFixed(2) },
        );
      } catch {
        // Notifications are non-critical.
      }
    }
  }
}
