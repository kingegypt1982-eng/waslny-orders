import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  AdminNotificationType,
  NotificationType,
  Prisma,
  SupportTicketCategory,
  SupportTicketStatus,
  UserRole,
} from '@prisma/client';
import { AdminNotificationsService } from '../admin-notifications/admin-notifications.service';
import { FirebaseService } from '../firebase/firebase.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { AdminCreateSupportTicketDto } from './dto/admin-create-support-ticket.dto';
import { AdminSupportQueryDto } from './dto/admin-support-query.dto';
import { CreateSupportTicketDto } from './dto/create-support-ticket.dto';
import { SupportTicketsQueryDto } from './dto/support-tickets-query.dto';

const MAX_OPEN_TICKETS = 5;
const MAX_MINE_LIMIT = 50;
const MAX_ADMIN_LIMIT = 100;
const ACTIVE_STATUSES: SupportTicketStatus[] = [
  SupportTicketStatus.OPEN,
  SupportTicketStatus.ANSWERED,
];

@Injectable()
export class SupportService {
  private readonly logger = new Logger(SupportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly adminNotifications: AdminNotificationsService,
    private readonly notifications: NotificationsService,
    private readonly firebase: FirebaseService,
  ) {}

  async create(userId: string, input: CreateSupportTicketDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true },
    });
    if (!user) throw new NotFoundException('User not found');

    if (input.orderId) {
      const order = await this.prisma.order.findUnique({
        where: { id: input.orderId },
        select: { clientId: true, captainId: true },
      });
      if (
        !order ||
        (order.clientId !== userId && order.captainId !== userId)
      ) {
        throw new BadRequestException({
          code: 'INVALID_ORDER',
          message: 'This order does not belong to your account.',
        });
      }
    }

    const openTickets = await this.prisma.supportTicket.count({
      // Admin-initiated tickets do not consume the user's own quota.
      where: { userId, status: { in: ACTIVE_STATUSES }, createdByAdminId: null },
    });
    if (openTickets >= MAX_OPEN_TICKETS) {
      throw new ConflictException({
        code: 'SUPPORT_TICKET_LIMIT',
        message: `You can have at most ${MAX_OPEN_TICKETS} open support tickets.`,
      });
    }

    const now = new Date();
    const ticket = await this.prisma.supportTicket.create({
      data: {
        userId,
        category: input.category,
        subject: input.subject,
        orderId: input.orderId || null,
        lastActivityAt: now,
        messages: {
          create: { senderId: userId, body: input.body },
        },
      },
      select: { id: true, subject: true, category: true },
    });

    await this.adminNotifications.create(
      AdminNotificationType.SUPPORT_TICKET,
      'New support ticket',
      `${user.name} opened "${ticket.subject}" (${ticket.category}).`,
      {
        ticketId: ticket.id,
        kind: 'CREATED',
        userId,
        subject: ticket.subject,
        category: ticket.category,
      } satisfies Prisma.InputJsonObject,
    );

    return this.getMineById(userId, ticket.id);
  }

  /**
   * Opens (or continues) a support conversation on behalf of a user.
   *
   * Admin-initiated tickets do not count toward the user's five-ticket quota
   * and are marked with `createdByAdminId`. When the same user already has a
   * non-CLOSED ticket for the same order, the message is appended instead of
   * creating a duplicate. Notification delivery is best-effort and runs only
   * after the transaction commits.
   */
  async adminCreate(adminId: string, input: AdminCreateSupportTicketDto) {
    const target = await this.prisma.user.findUnique({
      where: { id: input.userId },
      select: { id: true, name: true, role: true },
    });
    if (!target) {
      throw new NotFoundException({
        code: 'USER_NOT_FOUND',
        message: 'المستخدم المطلوب غير موجود.',
      });
    }
    if (target.role !== UserRole.CLIENT && target.role !== UserRole.CAPTAIN) {
      throw new BadRequestException({
        code: 'INVALID_TARGET_USER',
        message: 'يمكن إنشاء تذكرة دعم للعملاء أو المندوبين فقط.',
      });
    }

    const orderId = input.orderId?.trim() || null;
    if (orderId) {
      const order = await this.prisma.order.findUnique({
        where: { id: orderId },
        select: { clientId: true, captainId: true },
      });
      if (
        !order ||
        (order.clientId !== target.id && order.captainId !== target.id)
      ) {
        throw new BadRequestException({
          code: 'INVALID_ORDER',
          message: 'هذا الطلب غير موجود أو لا يخص المستخدم المحدد.',
        });
      }
    }

    const category =
      input.category ??
      (orderId ? SupportTicketCategory.TRIP : SupportTicketCategory.OTHER);

    // Reuse only a live conversation tied to an order; a CLOSED ticket must
    // stay closed and a general (orderless) message always starts a new thread.
    const existing = orderId
      ? await this.prisma.supportTicket.findFirst({
          where: {
            userId: target.id,
            orderId,
            status: { not: SupportTicketStatus.CLOSED },
          },
          orderBy: { lastActivityAt: 'desc' },
          select: { id: true, subject: true },
        })
      : null;

    if (existing) {
      const now = new Date();
      const ticket = await this.prisma.$transaction(async (tx) => {
        await tx.supportMessage.create({
          data: {
            ticketId: existing.id,
            senderId: adminId,
            isAdmin: true,
            body: input.message,
          },
        });
        return tx.supportTicket.update({
          where: { id: existing.id },
          data: { status: SupportTicketStatus.ANSWERED, lastActivityAt: now },
          select: { id: true, status: true },
        });
      });

      await this.notifyUserOfReply(
        {
          id: ticket.id,
          userId: target.id,
          subject: existing.subject,
          user: { name: target.name },
        },
        input.message,
        'رسالة من فريق الدعم',
      );

      return { id: ticket.id, status: ticket.status, reused: true };
    }

    const ticket = await this.prisma.$transaction((tx) =>
      tx.supportTicket.create({
        data: {
          userId: target.id,
          category,
          subject: input.subject,
          status: SupportTicketStatus.ANSWERED,
          orderId,
          createdByAdminId: adminId,
          lastActivityAt: new Date(),
          messages: {
            create: { senderId: adminId, isAdmin: true, body: input.message },
          },
        },
        select: { id: true, status: true },
      }),
    );

    await this.notifyUserOfReply(
      {
        id: ticket.id,
        userId: target.id,
        subject: input.subject,
        user: { name: target.name },
      },
      input.message,
      'رسالة من فريق الدعم',
    );

    return { id: ticket.id, status: ticket.status, reused: false };
  }

  async listMine(userId: string, query: SupportTicketsQueryDto) {
    const limit = Math.min(
      Math.max(Number(query.limit) || 20, 1),
      MAX_MINE_LIMIT,
    );
    const items = await this.prisma.supportTicket.findMany({
      where: { userId },
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: [{ lastActivityAt: 'desc' }, { id: 'desc' }],
      include: {
        messages: {
          take: 1,
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            body: true,
            isAdmin: true,
            createdAt: true,
          },
        },
        order: { select: { id: true, reference: true, status: true } },
        _count: { select: { messages: true } },
      },
    });
    return this.page(items, limit);
  }

  async getMine(userId: string, ticketId: string) {
    return this.getMineById(userId, ticketId);
  }

  async reply(userId: string, ticketId: string, body: string) {
    const ticket = await this.prisma.supportTicket.findFirst({
      where: { id: ticketId, userId },
      select: {
        id: true,
        status: true,
        subject: true,
        userId: true,
        user: { select: { name: true } },
      },
    });
    if (!ticket) throw new NotFoundException('Support ticket not found');
    if (ticket.status === SupportTicketStatus.CLOSED) {
      throw new ConflictException({
        code: 'SUPPORT_TICKET_CLOSED',
        message:
          'هذه التذكرة مغلقة. أرسل تذكرة جديدة إذا كنت بحاجة إلى مساعدة إضافية.',
      });
    }

    const now = new Date();
    const message = await this.prisma.$transaction(async (tx) => {
      const created = await tx.supportMessage.create({
        data: { ticketId, senderId: userId, body },
      });
      await tx.supportTicket.update({
        where: { id: ticketId },
        data: { status: SupportTicketStatus.OPEN, lastActivityAt: now },
      });
      return created;
    });

    await this.adminNotifications.create(
      AdminNotificationType.SUPPORT_TICKET,
      'Support ticket reply',
      `${ticket.user.name} replied to "${ticket.subject}".`,
      {
        ticketId,
        kind: 'USER_REPLY',
        userId,
        subject: ticket.subject,
      } satisfies Prisma.InputJsonObject,
    );

    return message;
  }

  async adminList(query: AdminSupportQueryDto) {
    const limit = Math.min(
      Math.max(Number(query.limit) || 50, 1),
      MAX_ADMIN_LIMIT,
    );
    const search = query.search?.trim();
    const where: Prisma.SupportTicketWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.orderId ? { orderId: query.orderId } : {}),
      ...(query.userId ? { userId: query.userId } : {}),
      ...(search
        ? {
            OR: [
              { subject: { contains: search, mode: 'insensitive' } },
              { user: { name: { contains: search, mode: 'insensitive' } } },
              { user: { email: { contains: search, mode: 'insensitive' } } },
              {
                order: {
                  reference: { contains: search, mode: 'insensitive' },
                },
              },
            ],
          }
        : {}),
    };
    const items = await this.prisma.supportTicket.findMany({
      where,
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: [{ lastActivityAt: 'desc' }, { id: 'desc' }],
      include: {
        user: { select: { id: true, name: true, email: true, role: true } },
        order: { select: { id: true, reference: true, status: true } },
        messages: {
          take: 1,
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            body: true,
            isAdmin: true,
            createdAt: true,
          },
        },
        _count: { select: { messages: true } },
      },
    });
    return this.page(
      items.map((item) => ({
        ...item,
        initiatedByAdmin: item.createdByAdminId != null,
      })),
      limit,
    );
  }

  async adminGet(ticketId: string) {
    const ticket = await this.prisma.supportTicket.findUnique({
      where: { id: ticketId },
      include: {
        user: { select: { id: true, name: true, email: true, role: true } },
        order: { select: { id: true, reference: true, status: true } },
        messages: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            body: true,
            isAdmin: true,
            createdAt: true,
            sender: { select: { id: true, name: true, role: true } },
          },
        },
      },
    });
    if (!ticket) throw new NotFoundException('Support ticket not found');
    return ticket;
  }

  async adminReply(adminId: string, ticketId: string, body: string) {
    const ticket = await this.prisma.supportTicket.findUnique({
      where: { id: ticketId },
      select: {
        id: true,
        status: true,
        subject: true,
        userId: true,
        user: { select: { name: true } },
      },
    });
    if (!ticket) throw new NotFoundException('Support ticket not found');
    if (ticket.status === SupportTicketStatus.CLOSED) {
      throw new ConflictException({
        code: 'SUPPORT_TICKET_CLOSED',
        message: 'Reopen this ticket before replying.',
      });
    }

    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.supportMessage.create({
        data: { ticketId, senderId: adminId, isAdmin: true, body },
      }),
      this.prisma.supportTicket.update({
        where: { id: ticketId },
        data: { status: SupportTicketStatus.ANSWERED, lastActivityAt: now },
      }),
    ]);

    await this.notifyUserOfReply(ticket, body);
    return this.adminGet(ticketId);
  }

  async setStatus(ticketId: string, status: SupportTicketStatus) {
    const ticket = await this.prisma.supportTicket.findUnique({
      where: { id: ticketId },
      select: { id: true },
    });
    if (!ticket) throw new NotFoundException('Support ticket not found');
    await this.prisma.supportTicket.update({
      where: { id: ticketId },
      data: { status, lastActivityAt: new Date() },
    });
    return this.adminGet(ticketId);
  }

  private async getMineById(userId: string, ticketId: string) {
    const ticket = await this.prisma.supportTicket.findFirst({
      where: { id: ticketId, userId },
      include: {
        order: { select: { id: true, reference: true, status: true } },
        messages: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            body: true,
            isAdmin: true,
            createdAt: true,
            sender: { select: { id: true, name: true, role: true } },
          },
        },
      },
    });
    if (!ticket) throw new NotFoundException('Support ticket not found');
    return ticket;
  }

  /**
   * The reply is already persisted before this runs. Both the in-app row and
   * the push are best-effort: a notification outage must never hide the reply
   * or make the admin request fail.
   */
  private async notifyUserOfReply(
    ticket: {
      id: string;
      userId: string;
      subject: string;
      user: { name: string };
    },
    reply: string,
    title = 'رد جديد من فريق الدعم',
  ) {
    const preview =
      reply.length > 120 ? `${reply.slice(0, 117).trimEnd()}...` : reply;
    const body = `تذكرة "${ticket.subject}": ${preview}`;

    try {
      await this.notifications.create(
        ticket.userId,
        title,
        body,
        NotificationType.ADMIN,
        {
          screen: 'SUPPORT_TICKET',
          ticketId: ticket.id,
        },
      );
    } catch (error) {
      this.logError('Could not create the in-app support notification', error);
    }

    try {
      const devices = await this.prisma.deviceToken.findMany({
        where: { userId: ticket.userId },
        select: { token: true },
      });
      const tokens = devices.map((device) => device.token);
      for (let offset = 0; offset < tokens.length; offset += 500) {
        const result = await this.firebase.sendMulticast(
          tokens.slice(offset, offset + 500),
          title,
          `تم الرد على تذكرتك: ${ticket.subject}`,
          {
            type: 'support_reply',
            screen: 'SUPPORT_TICKET',
            ticketId: ticket.id,
          },
        );
        if (result.invalidTokens.length > 0) {
          await this.prisma.deviceToken.deleteMany({
            where: { token: { in: result.invalidTokens } },
          });
        }
      }
    } catch (error) {
      this.logError('Could not send the support reply push', error);
    }
  }

  private page<T extends { id: string }>(items: T[], limit: number) {
    const hasMore = items.length > limit;
    const page = hasMore ? items.slice(0, limit) : items;
    return {
      items: page,
      nextCursor: hasMore ? page[page.length - 1]?.id ?? null : null,
    };
  }

  private logError(message: string, error: unknown) {
    const name = error instanceof Error ? error.name : 'UnknownError';
    this.logger.warn(`${message} (${name})`);
  }
}
