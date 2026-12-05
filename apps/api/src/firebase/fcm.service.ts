import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { FirebaseService } from './firebase.service';
import { CaptainStatus, OrderStatus, ShipmentCategory } from '@prisma/client';
import {
  DEFAULT_MAX_RADIUS_KM,
  DEFAULT_MIN_RADIUS_KM,
} from '../orders/orders.constants';

/**
 * How long a new-order alert is valid, in seconds. The app shows the same
 * window on the offer countdown and uses it to bound in-app sound repetition
 * and the background notification timeout. Keep in sync with
 * `kOfferCountdownSeconds` in the mobile availability screen.
 */
export const TRIP_ALERT_TTL_SECONDS = 30;

@Injectable()
export class FcmService {
  private readonly logger = new Logger(FcmService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly firebase: FirebaseService,
  ) {}

  /**
   * Sends a trip alert FCM notification to a specific captain.
   * This is called when a new order is created and we want to notify eligible captains.
   */
  async sendTripAlert(
    captainId: string,
    orderId: string,
    orderData: {
      reference: string;
      pickupLabel: string;
      deliveryLabel: string;
      category: ShipmentCategory;
      price: number;
      distanceKm: number;
      pickupLatitude: number;
      pickupLongitude: number;
    },
  ): Promise<boolean> {
    const captain = await this.prisma.captainProfile.findUnique({
      where: { userId: captainId },
      select: {
        fcmToken: true,
        isOnline: true,
        status: true,
        serviceRadiusKm: true,
      },
    });

    if (!captain) {
      this.logger.debug(`Captain ${captainId} not found for trip alert`);
      return false;
    }
    if (!captain.isOnline || captain.status !== 'ACTIVE') {
      this.logger.debug(`Captain ${captainId} is not online or not active`);
      return false;
    }

    const tokens = await this.captainTokens(captainId, captain.fcmToken);
    if (tokens.length === 0) {
      this.logger.debug(`Captain ${captainId} has no FCM token`);
      return false;
    }
    return this.sendTripAlertToTokens(captainId, tokens, orderId, orderData);
  }

  /**
   * All device tokens for a captain, de-duplicated. DeviceToken is the source
   * of truth (a captain may be signed in on several phones); the legacy
   * CaptainProfile.fcmToken is only used when the table has no rows for them.
   */
  private async captainTokens(
    captainId: string,
    legacyToken?: string | null,
  ): Promise<string[]> {
    const devices = await this.prisma.deviceToken.findMany({
      where: { userId: captainId },
      select: { token: true },
    });
    const tokens = this.uniqueTokens(devices.map((device) => device.token));
    if (tokens.length > 0) return tokens;
    const legacy = legacyToken?.trim();
    return legacy ? [legacy] : [];
  }

  private uniqueTokens(tokens: Array<string | null | undefined>): string[] {
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const token of tokens) {
      const normalized = token?.trim();
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      unique.push(normalized);
    }
    return unique;
  }

  private async sendTripAlertToTokens(
    captainId: string,
    tokens: string[],
    orderId: string,
    orderData: {
      reference: string;
      pickupLabel: string;
      deliveryLabel: string;
      category: ShipmentCategory;
      price: number;
      distanceKm: number;
      pickupLatitude: number;
      pickupLongitude: number;
    },
  ): Promise<boolean> {
    const title = 'طلب جديد متاح';
    const body = `طلب ${orderData.reference}: ${orderData.pickupLabel} → ${orderData.deliveryLabel} (${orderData.price} ج.م)`;
    const data = {
      type: 'trip_alert',
      orderId,
      reference: orderData.reference,
      // Data-only pushes carry the copy the app shows locally.
      title,
      body,
      pickupLabel: orderData.pickupLabel,
      deliveryLabel: orderData.deliveryLabel,
      category: orderData.category,
      price: orderData.price.toString(),
      distanceKm: orderData.distanceKm.toString(),
      pickupLatitude: orderData.pickupLatitude.toString(),
      pickupLongitude: orderData.pickupLongitude.toString(),
      // Explicit routing hints: this push is an unassigned offer, so the app
      // opens the home feed instead of a trip screen the server would 403.
      status: 'SEARCHING_CAPTAIN',
      assigned: 'false',
      offerDurationSeconds: String(TRIP_ALERT_TTL_SECONDS),
    };

    let delivered = 0;
    for (const token of tokens) {
      try {
        await this.firebase.sendDataMessage(token, data, {
          ttlSeconds: TRIP_ALERT_TTL_SECONDS,
        });
        delivered++;
      } catch (error) {
        this.logger.error(
          `Failed to send trip alert to captain ${captainId}:`,
          error,
        );
        if (this.isInvalidTokenError(error)) {
          await this.deleteInvalidToken(captainId, token);
        }
      }
    }

    if (delivered === 0) return false;
    this.logger.log(
      `Trip alert sent to captain ${captainId} for order ${orderId} devices=${delivered}`,
    );
    return true;
  }

  private isInvalidTokenError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    return /UNREGISTERED|INVALID_ARGUMENT|registration-token-not-registered|invalid-argument/i.test(
      message,
    );
  }

  /** Drops a token FCM rejected, from both storage locations. */
  private async deleteInvalidToken(
    captainId: string,
    token: string,
  ): Promise<void> {
    await this.prisma.deviceToken.deleteMany({ where: { token } });
    await this.prisma.captainProfile.updateMany({
      where: { userId: captainId, fcmToken: token },
      data: { fcmToken: null },
    });
    this.logger.warn(
      `Cleared invalid FCM device token for captain ${this.captainLogRef(captainId)}`,
    );
  }

  /**
   * Registers a device token. The token is unique across users: if it was
   * previously registered by another account, it is reassigned to this captain
   * so the old account can never receive this device's pushes. The legacy
   * CaptainProfile.fcmToken column is kept in sync for existing trip alerts.
   */
  async registerFcmToken(
    captainId: string,
    token: string,
    platform?: string,
  ): Promise<void> {
    const normalized = token.trim();
    const existing = await this.prisma.deviceToken.findUnique({
      where: { token: normalized },
      select: { userId: true },
    });

    await this.prisma.$transaction(async (tx) => {
      if (existing && existing.userId !== captainId) {
        await tx.captainProfile.updateMany({
          where: { userId: existing.userId, fcmToken: normalized },
          data: { fcmToken: null },
        });
      }
      await tx.deviceToken.upsert({
        where: { token: normalized },
        create: { userId: captainId, token: normalized, platform },
        update: { userId: captainId, platform },
      });
      await tx.captainProfile.updateMany({
        where: { userId: captainId },
        data: { fcmToken: normalized },
      });
    });
    this.logger.log(`FCM token registered for captain ${captainId}`);
  }

  /**
   * True only when the token belongs to this user. Used by the notification
   * diagnostics card so a stale token from a previous account is reported as
   * not registered instead of looking healthy.
   */
  async isDeviceTokenRegistered(
    userId: string,
    token: string,
  ): Promise<boolean> {
    const normalized = token.trim();
    if (!normalized) return false;
    const count = await this.prisma.deviceToken.count({
      where: { userId, token: normalized },
    });
    return count > 0;
  }

  /**
   * Clears a captain's FCM token on logout. When the app sends the token it
   * removes only that device; without a token it removes every device (e.g. a
   * legacy client). The legacy column is only cleared when it still points at
   * the removed token, so a newer login is never overwritten.
   */
  async clearFcmToken(captainId: string, token?: string): Promise<void> {
    const normalized = token?.trim();
    await this.prisma.$transaction(async (tx) => {
      if (normalized) {
        await tx.deviceToken.deleteMany({
          where: { userId: captainId, token: normalized },
        });
        await tx.captainProfile.updateMany({
          where: { userId: captainId, fcmToken: normalized },
          data: { fcmToken: null },
        });
      } else {
        await tx.deviceToken.deleteMany({ where: { userId: captainId } });
        await tx.captainProfile.updateMany({
          where: { userId: captainId },
          data: { fcmToken: null },
        });
      }
    });
    this.logger.log(`FCM token cleared for captain ${captainId}`);
  }

  /**
   * Best-effort push mirror of a regular in-app notification (client or
   * captain). Invalid device tokens are removed; failures never break the
   * caller's flow.
   */
  async notifyUser(
    userId: string,
    title: string,
    body: string,
    data?: Record<string, string>,
  ): Promise<void> {
    try {
      const devices = await this.prisma.deviceToken.findMany({
        where: { userId },
        select: { token: true },
      });
      const tokens = devices.map((device) => device.token);
      for (let offset = 0; offset < tokens.length; offset += 500) {
        const result = await this.firebase.sendMulticast(
          tokens.slice(offset, offset + 500),
          title,
          body,
          data,
        );
        if (result.invalidTokens.length > 0) {
          await this.prisma.deviceToken.deleteMany({
            where: { token: { in: result.invalidTokens } },
          });
        }
      }
    } catch (error) {
      // Static text only: error details could echo request internals.
      this.logger.warn(
        `Push notification skipped for ${this.captainLogRef(userId)} (${error instanceof Error ? error.name : 'UnknownError'})`,
      );
    }
  }

  /**
   * Sends a real trip-alert push to the signed-in captain for diagnostics.
   * It deliberately bypasses the online/wallet eligibility gates: the goal is
   * to verify the Android channel, sound and vibration on this device.
   */
  async sendTestTripAlert(
    userId: string,
  ): Promise<{ sent: boolean; reason?: string }> {
    const captain = await this.prisma.captainProfile.findUnique({
      where: { userId },
      select: { fcmToken: true },
    });
    if (!captain?.fcmToken) return { sent: false, reason: 'NO_TOKEN' };

    try {
      const title = 'اختبار تنبيه الرحلة';
      const body =
        'هذا تنبيه تجريبي للتأكد من الصوت والاهتزاز. لا حاجة لقبول أي طلب.';
      await this.firebase.sendDataMessage(
        captain.fcmToken,
        {
          type: 'trip_alert',
          orderId: 'test-alert',
          reference: 'TEST',
          title,
          body,
          status: 'SEARCHING_CAPTAIN',
          assigned: 'false',
          test: 'true',
          offerDurationSeconds: String(TRIP_ALERT_TTL_SECONDS),
        },
        { ttlSeconds: TRIP_ALERT_TTL_SECONDS },
      );
      this.logger.log(`Test trip alert sent to captain ${userId}`);
      return { sent: true };
    } catch (error) {
      this.logger.error(`Failed to send test trip alert to ${userId}:`, error);
      return { sent: false, reason: 'SEND_FAILED' };
    }
  }

  /**
   * Finds eligible captains for a new order and sends trip alerts to them.
   * Eligibility: ACTIVE status, isOnline=true, within service radius, sufficient wallet balance.
   */
  async notifyEligibleCaptains(orderId: string): Promise<number> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        reference: true,
        pickupLabel: true,
        deliveryLabel: true,
        category: true,
        price: true,
        distanceKm: true,
        pickupLatitude: true,
        pickupLongitude: true,
        commission: true,
      },
    });

    if (!order) {
      this.logger.warn(`Order ${orderId} not found for captain notification`);
      return 0;
    }

    const settings = await this.prisma.pricingSettings.findUnique({
      where: { id: 'default' },
    });
    const minWalletBalance = Number(settings?.minimumWalletBalance ?? 0);
    const minRadiusKm = Number(settings?.minRadiusKm ?? DEFAULT_MIN_RADIUS_KM);
    const maxRadiusLimitKm = Number(
      settings?.maxRadiusKm ?? DEFAULT_MAX_RADIUS_KM,
    );

    // Load every profile and apply the same eligibility rules in code so each
    // skip reason can be counted. No FCM token is ever included in the logs.
    const captains = await this.prisma.captainProfile.findMany({
      select: {
        userId: true,
        fcmToken: true,
        serviceRadiusKm: true,
        lastLat: true,
        lastLng: true,
        isOnline: true,
        status: true,
      },
    });

    // One query for every candidate's registered devices instead of one per
    // captain. The legacy single-token column stays as a fallback.
    const deviceTokens = await this.prisma.deviceToken.findMany({
      where: { userId: { in: captains.map((captain) => captain.userId) } },
      select: { userId: true, token: true },
    });
    const tokensByCaptain = new Map<string, string[]>();
    for (const device of deviceTokens) {
      const list = tokensByCaptain.get(device.userId) ?? [];
      list.push(device.token);
      tokensByCaptain.set(device.userId, list);
    }

    const skipped = {
      inactive: 0,
      noToken: 0,
      offline: 0,
      wallet: 0,
      radius: 0,
    };
    let notified = 0;

    for (const captain of captains) {
      // The captain reference is a stable hash: it correlates every order for
      // the same captain without logging a user id, device token or location.
      const captainRef = this.captainLogRef(captain.userId);
      if (captain.status !== CaptainStatus.ACTIVE) {
        skipped.inactive++;
        this.logger.debug(
          `Trip alert skip order=${orderId} captain=${captainRef} ` +
            `reason=ACCOUNT_${captain.status}`,
        );
        continue;
      }
      const deviceTokensForCaptain = this.uniqueTokens(
        tokensByCaptain.get(captain.userId) ?? [],
      );
      const tokens =
        deviceTokensForCaptain.length > 0
          ? deviceTokensForCaptain
          : this.uniqueTokens([captain.fcmToken]);
      if (tokens.length === 0) {
        skipped.noToken++;
        this.logger.log(
          `Trip alert skip order=${orderId} captain=${captainRef} ` +
            'reason=NO_DEVICE_TOKEN',
        );
        continue;
      }
      if (!captain.isOnline) {
        skipped.offline++;
        this.logger.log(
          `Trip alert skip order=${orderId} captain=${captainRef} ` +
            'reason=OFFLINE',
        );
        continue;
      }

      // Check wallet balance
      const wallet = await this.prisma.wallet.findUnique({
        where: { userId: captain.userId },
        select: { balance: true },
      });
      if (!wallet || Number(wallet.balance) < minWalletBalance) {
        skipped.wallet++;
        this.logger.log(
          `Trip alert skip order=${orderId} captain=${captainRef} ` +
            `reason=WALLET_BELOW_MINIMUM minimum=${minWalletBalance}`,
        );
        continue;
      }

      // Check distance if captain has location
      if (captain.lastLat !== null && captain.lastLng !== null) {
        const distance = this.distanceKm(
          captain.lastLat,
          captain.lastLng,
          order.pickupLatitude,
          order.pickupLongitude,
        );
        // Use the same clamp as `GET /orders/available`, so an order that the
        // feed shows can never be excluded from the push by the admin radius
        // band (or vice versa).
        const ownRadiusKm = Number(captain.serviceRadiusKm) || maxRadiusLimitKm;
        const maxRadius = Math.max(
          minRadiusKm,
          Math.min(ownRadiusKm, maxRadiusLimitKm),
        );
        if (distance > maxRadius) {
          skipped.radius++;
          this.logger.log(
            `Trip alert skip order=${orderId} captain=${captainRef} ` +
              `reason=OUTSIDE_SERVICE_RADIUS ` +
              `distanceKm=${distance.toFixed(2)} radiusKm=${maxRadius}`,
          );
          continue;
        }
      }

      const sent = await this.sendTripAlertToTokens(
        captain.userId,
        tokens,
        orderId,
        {
          reference: order.reference,
          pickupLabel: order.pickupLabel,
          deliveryLabel: order.deliveryLabel,
          category: order.category,
          price: Number(order.price),
          distanceKm: Number(order.distanceKm),
          pickupLatitude: order.pickupLatitude,
          pickupLongitude: order.pickupLongitude,
        },
      );
      if (sent) notified++;
    }

    this.logger.log(
      `Trip alert summary order=${orderId} totalCandidates=${captains.length} ` +
        `skippedInactive=${skipped.inactive} skippedNoToken=${skipped.noToken} ` +
        `skippedOffline=${skipped.offline} skippedWallet=${skipped.wallet} ` +
        `skippedRadius=${skipped.radius} notified=${notified}`,
    );
    return notified;
  }

  /**
   * Cancels trip alerts for an order by sending cancel notifications to all assigned captains.
   * Called when order is cancelled, accepted by another captain, or expires.
   */
  async cancelTripAlert(orderId: string): Promise<void> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { captainId: true, reference: true },
    });

    if (!order?.captainId) {
      this.logger.debug(
        `No captain assigned to order ${orderId} for cancel alert`,
      );
      return;
    }

    try {
      await this.sendCancelAlert(
        order.captainId,
        orderId,
        order.reference ?? 'This order',
      );
      this.logger.log(
        `Cancelled trip alert sent to captain for order ${orderId}`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to send cancel alert for order ${orderId}:`,
        error,
      );
    }
  }

  /**
   * Sends a cancel alert to a specific captain for an order.
   * The mobile app should handle this by stopping any ongoing trip alerts.
   */
  private async sendCancelAlert(
    captainId: string,
    orderId: string,
    reference: string,
  ): Promise<void> {
    const captain = await this.prisma.captainProfile.findUnique({
      where: { userId: captainId },
      select: { fcmToken: true },
    });
    const tokens = await this.captainTokens(captainId, captain?.fcmToken);
    if (tokens.length === 0) {
      this.logger.debug(`Captain ${captainId} has no FCM token for cancel`);
      return;
    }

    const data = {
      type: 'trip_cancel',
      orderId,
      reference,
      status: 'CANCELLED',
      assigned: 'true',
      title: 'طلب أُلغي',
      body: 'الطلب $reference تم إلغاؤه أو حُجز من قبل مندوب آخر',
    };

    // Data-only so the background isolate runs and can remove the insistent
    // offer notification. A `notification` block would be rendered by the OS
    // and would not reliably wake `onBackgroundMessage` to cancel it.
    for (const token of tokens) {
      try {
        await this.firebase.sendDataMessage(token, data, {
          ttlSeconds: TRIP_ALERT_TTL_SECONDS,
        });
      } catch (error) {
        this.logger.error(
          `Failed to send cancel alert to captain ${captainId}:`,
          error,
        );
        if (this.isInvalidTokenError(error)) {
          await this.deleteInvalidToken(captainId, token);
        }
      }
    }
  }

  /**
   * Stable, non-reversible reference for eligibility logs. It lets support
   * correlate several skipped orders for the same captain without exposing a
   * user id or any device credential.
   */
  private captainLogRef(userId: string): string {
    let hash = 0x811c9dc5;
    for (let index = 0; index < userId.length; index++) {
      hash ^= userId.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return `#${hash.toString(36).padStart(7, '0')}`;
  }

  private distanceKm(
    lat1: number,
    lon1: number,
    lat2: number,
    lon2: number,
  ): number {
    const radians = (degrees: number) => (degrees * Math.PI) / 180;
    const deltaLat = radians(lat2 - lat1);
    const deltaLon = radians(lon2 - lon1);
    const arc =
      Math.sin(deltaLat / 2) ** 2 +
      Math.cos(radians(lat1)) *
        Math.cos(radians(lat2)) *
        Math.sin(deltaLon / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(arc), Math.sqrt(1 - arc));
  }
}
