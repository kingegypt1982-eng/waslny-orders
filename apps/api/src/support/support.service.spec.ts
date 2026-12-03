import { BadRequestException, NotFoundException } from '@nestjs/common';
import { SupportService } from './support.service';

function setup() {
  const tx = {
    supportMessage: {
      create: jest.fn().mockImplementation(async ({ data }) => ({
        id: 'm1',
        ...data,
      })),
    },
    supportTicket: {
      update: jest.fn().mockResolvedValue({ id: 't1' }),
    },
  };
  const prisma = {
    user: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'u1',
        name: 'Client One',
        email: 'u1@x.com',
      }),
    },
    order: { findUnique: jest.fn() },
    supportTicket: {
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn().mockResolvedValue({
        id: 't1',
        subject: 'Wallet issue',
        category: 'PAYMENT',
      }),
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
      update: jest.fn().mockResolvedValue({ id: 't1' }),
    },
    supportMessage: {
      create: jest.fn().mockResolvedValue({ id: 'm1', body: 'Reply' }),
    },
    deviceToken: {
      findMany: jest.fn().mockResolvedValue([{ token: 'device-1' }]),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    $transaction: jest.fn((input: unknown): any => {
      if (typeof input === 'function') {
        return (input as (client: typeof tx) => unknown)(tx);
      }
      return Promise.all(input as Promise<unknown>[]);
    }),
  };
  const adminNotifications = { create: jest.fn().mockResolvedValue(undefined) };
  const notifications = { create: jest.fn().mockResolvedValue({ id: 'n1' }) };
  const firebase = {
    sendMulticast: jest
      .fn()
      .mockResolvedValue({ successCount: 1, failureCount: 0, invalidTokens: [] }),
  };
  const service = new SupportService(
    prisma as never,
    adminNotifications as never,
    notifications as never,
    firebase as never,
  );
  return { service, prisma, tx, adminNotifications, notifications, firebase };
}

describe('SupportService', () => {
  it('creates the ticket, its first message and the admin notification', async () => {
    const { service, prisma, adminNotifications } = setup();
    prisma.supportTicket.findFirst.mockResolvedValue({ id: 't1', messages: [] });

    const result = await service.create('u1', {
      category: 'PAYMENT',
      subject: 'Wallet issue',
      body: 'I was charged twice.',
    } as never);

    expect(result).toEqual({ id: 't1', messages: [] });
    expect(prisma.supportTicket.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'u1',
          subject: 'Wallet issue',
          messages: {
            create: { senderId: 'u1', body: 'I was charged twice.' },
          },
        }),
      }),
    );
    expect(adminNotifications.create).toHaveBeenCalledWith(
      'SUPPORT_TICKET',
      expect.any(String),
      expect.stringContaining('Client One'),
      expect.objectContaining({ ticketId: 't1', kind: 'CREATED', userId: 'u1' }),
    );
  });

  it('rejects an order that does not belong to the caller', async () => {
    const { service, prisma, adminNotifications } = setup();
    prisma.order.findUnique.mockResolvedValue({
      clientId: 'someone-else',
      captainId: 'another-captain',
    });

    await expect(
      service.create('u1', {
        category: 'TRIP',
        subject: 'Order issue',
        body: 'Problem',
        orderId: 'o1',
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.supportTicket.create).not.toHaveBeenCalled();
    expect(adminNotifications.create).not.toHaveBeenCalled();
  });

  it('blocks a sixth active ticket', async () => {
    const { service, prisma } = setup();
    prisma.supportTicket.count.mockResolvedValue(5);

    await expect(
      service.create('u1', {
        category: 'OTHER',
        subject: 'One more',
        body: 'Please',
      } as never),
    ).rejects.toThrow('at most 5');
    expect(prisma.supportTicket.create).not.toHaveBeenCalled();
  });

  it('never returns a ticket owned by someone else', async () => {
    const { service, prisma } = setup();
    prisma.supportTicket.findFirst.mockResolvedValue(null);

    await expect(service.getMine('u1', 't-other')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.supportTicket.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 't-other', userId: 'u1' } }),
    );
  });

  it('rejects a reply to a closed ticket before writing anything', async () => {
    const { service, prisma } = setup();
    prisma.supportTicket.findFirst.mockResolvedValue({
      id: 't1',
      status: 'CLOSED',
      subject: 'Old ticket',
      userId: 'u1',
      user: { name: 'Client One' },
    });

    await expect(service.reply('u1', 't1', 'Hello')).rejects.toMatchObject({
      response: {
        code: 'SUPPORT_TICKET_CLOSED',
        message: expect.stringContaining('هذه التذكرة مغلقة'),
      },
    });
    expect(prisma.supportMessage.create).not.toHaveBeenCalled();
  });

  it('reopens an answered ticket when the user replies', async () => {
    const { service, prisma, tx, adminNotifications } = setup();
    prisma.supportTicket.findFirst.mockResolvedValue({
      id: 't1',
      status: 'ANSWERED',
      subject: 'Wallet issue',
      userId: 'u1',
      user: { name: 'Client One' },
    });

    const message = await service.reply('u1', 't1', 'Still broken');

    expect(message).toEqual({ id: 'm1', ticketId: 't1', senderId: 'u1', body: 'Still broken' });
    expect(tx.supportTicket.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: expect.objectContaining({ status: 'OPEN' }),
    });
    expect(adminNotifications.create).toHaveBeenCalledWith(
      'SUPPORT_TICKET',
      expect.any(String),
      expect.stringContaining('replied'),
      expect.objectContaining({ ticketId: 't1', kind: 'USER_REPLY' }),
    );
  });

  it('marks an admin reply as ANSWERED and notifies the owner in-app and by push', async () => {
    const { service, prisma, notifications, firebase } = setup();
    prisma.supportTicket.findUnique.mockResolvedValue({
      id: 't1',
      status: 'OPEN',
      subject: 'Wallet issue',
      userId: 'u1',
      user: { name: 'Client One' },
    });
    prisma.$transaction.mockResolvedValue([]);

    await service.adminReply('admin', 't1', 'We refunded the amount.');

    expect(prisma.supportTicket.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: expect.objectContaining({ status: 'ANSWERED' }),
    });
    expect(notifications.create).toHaveBeenCalledWith(
      'u1',
      expect.any(String),
      expect.stringContaining('Wallet issue'),
      'ADMIN',
      expect.objectContaining({ screen: 'SUPPORT_TICKET', ticketId: 't1' }),
    );
    expect(firebase.sendMulticast).toHaveBeenCalledWith(
      ['device-1'],
      expect.any(String),
      expect.stringContaining('Wallet issue'),
      expect.objectContaining({ type: 'support_reply', ticketId: 't1' }),
    );
  });

  it('still returns the reply when both notification channels fail', async () => {
    const { service, prisma, notifications, firebase } = setup();
    prisma.supportTicket.findUnique.mockResolvedValue({
      id: 't1',
      status: 'OPEN',
      subject: 'Wallet issue',
      userId: 'u1',
      user: { name: 'Client One' },
    });
    prisma.$transaction.mockResolvedValue([]);
    notifications.create.mockRejectedValue(new Error('db down'));
    firebase.sendMulticast.mockRejectedValue(new Error('fcm down'));

    await expect(
      service.adminReply('admin', 't1', 'We refunded the amount.'),
    ).resolves.toBeDefined();
  });

  it('filters the admin list by status and search and paginates by cursor', async () => {
    const { service, prisma } = setup();
    prisma.supportTicket.findMany.mockResolvedValue([
      { id: 't2' },
      { id: 't1' },
    ]);

    const result = await service.adminList({
      status: 'OPEN',
      search: 'wallet',
      limit: 1,
    } as never);

    expect(prisma.supportTicket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: 'OPEN',
          OR: expect.any(Array),
        }),
        take: 2,
      }),
    );
    expect(result).toEqual({ items: [{ id: 't2' }], nextCursor: 't2' });
  });

  it('closes and reopens only an existing ticket', async () => {
    const { service, prisma } = setup();
    prisma.supportTicket.findUnique.mockResolvedValue({ id: 't1' });
    prisma.supportTicket.findUnique.mockResolvedValueOnce(null);

    await expect(service.setStatus('missing', 'CLOSED' as never)).rejects.toBeInstanceOf(
      NotFoundException,
    );

    await service.setStatus('t1', 'CLOSED' as never);
    expect(prisma.supportTicket.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: expect.objectContaining({ status: 'CLOSED' }),
    });
  });
});
