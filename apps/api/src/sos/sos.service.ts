import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  AdminNotificationType,
  Prisma,
  SosStatus,
} from '@prisma/client';
import { AdminNotificationsService } from '../admin-notifications/admin-notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateSosDto } from './dto/create-sos.dto';
import { UpdateEmergencyNumbersDto } from './dto/update-emergency-numbers.dto';
import { SosWebhookService } from './sos-webhook.service';

const MAX_LIST_LIMIT = 100;

export interface SosListQuery {
  status?: SosStatus;
  limit?: number;
  cursor?: string;
}

@Injectable()
export class SosService {
  private readonly logger = new Logger(SosService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly adminNotifications: AdminNotificationsService,
    private readonly webhook: SosWebhookService,
  ) {}

  /**
   * Persists the alert first. The admin notification and the optional webhook
   * are best-effort side effects and can never roll the alert back.
   */
  async create(userId: string, input: CreateSosDto) {
    const captain = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, phone: true, suspendedAt: true },
    });
    if (!captain) throw new NotFoundException('Captain not found');
    if (captain.suspendedAt) {
      throw new ForbiddenException({
        code: 'CAPTAIN_SUSPENDED',
        message: 'A suspended captain cannot raise an SOS alert.',
      });
    }

    let order: { id: string; reference: string } | null = null;
    if (input.orderId) {
      const found = await this.prisma.order.findUnique({
        where: { id: input.orderId },
        select: { id: true, reference: true, captainId: true },
      });
      if (!found || found.captainId !== userId) {
        throw new BadRequestException({
          code: 'INVALID_ORDER',
          message: 'The order is not assigned to this captain.',
        });
      }
      order = { id: found.id, reference: found.reference };
    }

    const alert = await this.prisma.sosAlert.create({
      data: {
        userId,
        orderId: order?.id,
        latitude: input.latitude ?? null,
        longitude: input.longitude ?? null,
        accuracy: input.accuracy ?? null,
      },
    });

    this.logger.warn(
      `SOS alert ${alert.id} created by captain ${userId}` +
        ` order=${order?.id ?? '-'} location=${input.latitude ?? '-'},${input.longitude ?? '-'}`,
    );

    await this.adminNotifications.create(
      AdminNotificationType.SOS_ALERT,
      '🚨 تنبيه استغاثة من كابتن',
      `${captain.name} أرسل تنبيه استغاثة` +
        (order ? ` على الطلب ${order.reference}` : '') +
        '. افتح صفحة SOS فورًا.',
      {
        sosId: alert.id,
        captainId: userId,
        captainName: captain.name,
        phone: captain.phone,
        orderId: order?.id ?? null,
        orderReference: order?.reference ?? null,
        latitude: input.latitude ?? null,
        longitude: input.longitude ?? null,
      } satisfies Prisma.InputJsonObject,
    );

    // Fire-and-forget: a slow webhook must not delay the captain's confirmation.
    void this.webhook.notify({
      alertId: alert.id,
      captainId: userId,
      captainName: captain.name,
      captainPhone: captain.phone,
      orderId: order?.id ?? null,
      orderReference: order?.reference ?? null,
      latitude: input.latitude ?? null,
      longitude: input.longitude ?? null,
      accuracy: input.accuracy ?? null,
      createdAt: alert.createdAt,
    });

    return { alert, delivered: true as const };
  }

  /** The captain cancels their own alert ("I am safe" / false alarm). */
  async cancelByCaptain(userId: string, alertId: string, note?: string) {
    const alert = await this.prisma.sosAlert.findFirst({
      where: { id: alertId, userId },
      select: { id: true, status: true },
    });
    if (!alert) throw new NotFoundException('SOS alert not found');
    if (
      alert.status === SosStatus.RESOLVED ||
      alert.status === SosStatus.FALSE_ALARM
    ) {
      return this.prisma.sosAlert.findUnique({ where: { id: alertId } });
    }
    return this.prisma.sosAlert.update({
      where: { id: alertId },
      data: {
        status: SosStatus.FALSE_ALARM,
        resolvedAt: new Date(),
        resolutionNote: note?.trim() || 'أبلغ الكابتن أنه بخير',
      },
    });
  }

  async list(query: SosListQuery) {
    const limit = Math.min(
      Math.max(Number(query.limit) || 50, 1),
      MAX_LIST_LIMIT,
    );
    const where: Prisma.SosAlertWhereInput = query.status
      ? { status: query.status }
      : {};
    const items = await this.prisma.sosAlert.findMany({
      where,
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: { createdAt: 'desc' },
      include: {
        user: { select: { id: true, name: true, phone: true } },
        order: { select: { id: true, reference: true, status: true } },
      },
    });
    const hasMore = items.length > limit;
    const page = hasMore ? items.slice(0, limit) : items;
    return {
      items: page,
      nextCursor: hasMore ? page[page.length - 1]?.id ?? null : null,
    };
  }

  async activeCount() {
    const count = await this.prisma.sosAlert.count({
      where: { status: { in: [SosStatus.ACTIVE, SosStatus.ACKNOWLEDGED] } },
    });
    return { count };
  }

  async acknowledge(adminId: string, alertId: string) {
    const existing = await this.prisma.sosAlert.findUnique({
      where: { id: alertId },
      select: { id: true, status: true },
    });
    if (!existing) throw new NotFoundException('SOS alert not found');
    if (existing.status !== SosStatus.ACTIVE) {
      return this.prisma.sosAlert.findUnique({ where: { id: alertId } });
    }
    const updated = await this.prisma.sosAlert.update({
      where: { id: alertId },
      data: {
        status: SosStatus.ACKNOWLEDGED,
        acknowledgedById: adminId,
        acknowledgedAt: new Date(),
      },
    });
    this.logger.log(`SOS alert ${alertId} acknowledged by admin ${adminId}`);
    return updated;
  }

  async resolve(adminId: string, alertId: string, note?: string) {
    return this.closeByAdmin(
      adminId,
      alertId,
      SosStatus.RESOLVED,
      note,
      'resolved',
    );
  }

  async markFalseAlarm(adminId: string, alertId: string, note?: string) {
    return this.closeByAdmin(
      adminId,
      alertId,
      SosStatus.FALSE_ALARM,
      note,
      'marked as a false alarm',
    );
  }

  private async closeByAdmin(
    adminId: string,
    alertId: string,
    status: SosStatus,
    note: string | undefined,
    action: string,
  ) {
    const existing = await this.prisma.sosAlert.findUnique({
      where: { id: alertId },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('SOS alert not found');
    const updated = await this.prisma.sosAlert.update({
      where: { id: alertId },
      data: {
        status,
        resolvedById: adminId,
        resolvedAt: new Date(),
        resolutionNote: note?.trim() || null,
        // Record who first responded even when the admin closes directly.
        acknowledgedById: adminId,
        acknowledgedAt: new Date(),
      },
    });
    this.logger.log(`SOS alert ${alertId} ${action} by admin ${adminId}`);
    return updated;
  }

  async getEmergencySettings() {
    const settings = await this.prisma.appSettings.upsert({
      where: { id: 'default' },
      create: {},
      update: {},
      select: { emergencyNumber1: true, emergencyNumber2: true },
    });
    return settings;
  }

  async updateEmergencySettings(input: UpdateEmergencyNumbersDto) {
    return this.prisma.appSettings.upsert({
      where: { id: 'default' },
      create: {
        emergencyNumber1: input.emergencyNumber1.trim(),
        emergencyNumber2: input.emergencyNumber2.trim(),
      },
      update: {
        emergencyNumber1: input.emergencyNumber1.trim(),
        emergencyNumber2: input.emergencyNumber2.trim(),
      },
      select: { emergencyNumber1: true, emergencyNumber2: true },
    });
  }
}
