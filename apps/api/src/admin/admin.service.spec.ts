import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Readable } from 'stream';
import type { AdminSection } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { OrderEventsService } from '../order-events/order-events.service';
import { PrismaService } from '../prisma/prisma.service';
import { AdminService } from './admin.service';
import { ChatService } from '../firebase/chat.service';
import { PROOF_FILE_UNAVAILABLE_MESSAGE } from '../storage/object-storage';

describe('AdminService', () => {
  const tx = {
    order: { findUnique: jest.fn(), update: jest.fn() },
    orderEvent: { create: jest.fn().mockResolvedValue({ id: 'e1' }) },
    captainProfile: { findUnique: jest.fn(), update: jest.fn() },
    wallet: { updateMany: jest.fn(), update: jest.fn(), upsert: jest.fn() },
    walletTransaction: { create: jest.fn(), findFirst: jest.fn() },
    captainAdvance: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn(), aggregate: jest.fn() },
    commissionRefundCase: { create: jest.fn(), findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
    pricingSettings: { upsert: jest.fn() },
    welcomeBonusGrant: { findUnique: jest.fn().mockResolvedValue(null) },
    advanceRequest: { updateMany: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
  };
  const prisma = {
    user: { count: jest.fn(), findMany: jest.fn(), update: jest.fn(), findUnique: jest.fn() },
    captainProfile: { count: jest.fn(), findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    order: { count: jest.fn(), aggregate: jest.fn(), findMany: jest.fn(), findUnique: jest.fn() },
    topUp: { count: jest.fn() },
    captainAdvance: { findMany: jest.fn(), findUnique: jest.fn() },
    orderEvent: { findMany: jest.fn() },
    orderProof: { findMany: jest.fn() },
    policyAcknowledgement: { findMany: jest.fn() },
    purchaseInvoice: { findUnique: jest.fn() },
    walletTransaction: { findMany: jest.fn() },
    pricingSettings: { upsert: jest.fn() },
    commissionRefundCase: { create: jest.fn(), findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
    advanceRequest: { findUnique: jest.fn(), updateMany: jest.fn(), findMany: jest.fn() },
    $transaction: jest.fn(async (callback: any) => callback(tx)),
  };
  const notifications = { create: jest.fn().mockResolvedValue({ id: 'n1' }) };
  const chat = { getOrderChat: jest.fn() };
  const orderEvents = new OrderEventsService(prisma as unknown as PrismaService);

  const crypto = { decrypt: jest.fn(), encrypt: jest.fn(), hash: jest.fn(), last4: jest.fn() };
  const storage = { get: jest.fn(), list: jest.fn() };
  const proofStorage = { get: jest.fn(), put: jest.fn(), delete: jest.fn(), exists: jest.fn(), list: jest.fn() };
  const fcm = { notifyUser: jest.fn().mockResolvedValue(undefined) };
  const welcomeOffer = { ensureGrant: jest.fn().mockResolvedValue({ granted: false, reason: 'disabled' }) };
  const referrals = { qualify: jest.fn().mockResolvedValue({ status: 'skipped', paidRewardIds: [] }) };
  const service = new AdminService(
    prisma as unknown as PrismaService,
    notifications as unknown as NotificationsService,
    orderEvents,
    chat as any,
    crypto as any,
    storage as any,
    fcm as any,
    proofStorage as any,
    welcomeOffer as any,
    referrals as any,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', role: 'CAPTAIN' });
    prisma.$transaction.mockImplementation(async (callback: any) => callback(tx));
    tx.pricingSettings.upsert.mockResolvedValue({ commissionPercent: 10, commissionRefundDelayHours: 24 });
    tx.welcomeBonusGrant.findUnique.mockResolvedValue(null);
    storage.get.mockResolvedValue({
      stream: 'stream',
      contentType: 'image/jpeg',
      key: 'captains/u1/a.jpg',
    });
    storage.list.mockResolvedValue([]);
    proofStorage.get.mockResolvedValue({
      stream: Readable.from(['photo']),
      contentType: 'image/jpeg',
      key: 'orders/o1/invoice/inv.jpg',
    });
  });

  it('returns dashboard stats with totals, revenue and commission', async () => {
    prisma.user.count.mockResolvedValue(10);
    prisma.captainProfile.count.mockResolvedValueOnce(5).mockResolvedValueOnce(2);
    prisma.order.count.mockResolvedValueOnce(7).mockResolvedValueOnce(100);
    prisma.order.aggregate.mockResolvedValue({ _count: { id: 3 }, _sum: { price: 300, commission: 30 } });
    prisma.order.findMany.mockResolvedValue([]);

    const stats = await service.dashboard();

    expect(stats).toMatchObject({
      clients: 10, captains: 5, pendingCaptains: 2, openOrders: 7,
      totalOrders: 100, completedOrders: 3, revenue: 300, commission: 30,
    });
  });

  it('marks the dashboard FULL for an owner', async () => {
    prisma.user.count.mockResolvedValue(10);
    prisma.captainProfile.count.mockResolvedValueOnce(5).mockResolvedValueOnce(2);
    prisma.order.count.mockResolvedValueOnce(7).mockResolvedValueOnce(100);
    prisma.order.aggregate.mockResolvedValue({ _count: { id: 3 }, _sum: { price: 300, commission: 30 } });
    prisma.order.findMany.mockResolvedValue([]);

    const stats = await service.dashboard({
      isOwner: true,
      implicitOwner: false,
      disabled: false,
      sections: [],
    });

    expect(stats).toMatchObject({ scope: 'FULL', revenue: 300, totalOrders: 100 });
  });

  it('zeros the numbers outside a scoped admin sections', async () => {
    prisma.user.count.mockResolvedValue(10);
    prisma.captainProfile.count.mockResolvedValueOnce(5).mockResolvedValueOnce(2);
    prisma.order.count.mockResolvedValueOnce(7).mockResolvedValueOnce(100);
    prisma.order.aggregate.mockResolvedValue({ _count: { id: 3 }, _sum: { price: 300, commission: 30 } });
    prisma.order.findMany.mockResolvedValue([]);

    const stats = await service.dashboard({
      isOwner: false,
      implicitOwner: false,
      disabled: false,
      sections: [{ section: 'SUPPORT', level: 'VIEW' }],
    });

    expect(stats).toMatchObject({
      scope: 'PARTIAL',
      clients: 10,
      captains: 0,
      pendingCaptains: 0,
      openOrders: 0,
      totalOrders: 0,
      completedOrders: 0,
      revenue: 0,
      commission: 0,
      recentOrders: [],
      weeklyRevenue: [],
    });
    expect(stats.access).toMatchObject({ isOwner: false, sections: [{ section: 'SUPPORT', level: 'VIEW' }] });
  });

  it('keeps operations counters for an operations-scoped admin', async () => {
    prisma.user.count.mockResolvedValue(10);
    prisma.captainProfile.count.mockResolvedValueOnce(5).mockResolvedValueOnce(2);
    prisma.order.count.mockResolvedValueOnce(7).mockResolvedValueOnce(100);
    prisma.order.aggregate.mockResolvedValue({ _count: { id: 3 }, _sum: { price: 300, commission: 30 } });
    prisma.order.findMany.mockResolvedValue([]);

    const stats = await service.dashboard({
      isOwner: false,
      implicitOwner: false,
      disabled: false,
      sections: [{ section: 'OPERATIONS', level: 'VIEW' }],
    });

    expect(stats).toMatchObject({ openOrders: 7, clients: 0, captains: 0, revenue: 0 });
  });

  it('lists orders with status/date/captain/client filters', async () => {
    prisma.order.findMany.mockResolvedValue([]);

    await service.orders({ status: 'DELIVERED', from: '2026-01-01', to: '2026-12-31', captainId: 'cap1', clientId: 'c1' });

    expect(prisma.order.findMany).toHaveBeenCalledWith({
      where: {
        status: 'DELIVERED',
        captainId: 'cap1',
        clientId: 'c1',
        createdAt: { gte: new Date('2026-01-01'), lte: new Date('2026-12-31') },
      },
      take: 100, skip: 0,
      orderBy: { createdAt: 'desc' },
      include: expect.anything(),
    });
  });

  it('adds documentStates to admin captain details without dropping existing fields', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      userId: 'u1',
      status: 'PENDING',
      nationalIdDocument: 'captains/u1/identity/a.jpg',
      licenseDocument: 'captains/u1/license/gone.jpg',
      nationalIdEncrypted: 'ciphertext',
      nationalIdHash: 'hash',
      user: { id: 'u1', name: 'Cap' },
    });
    storage.list.mockResolvedValue(['captains/u1/identity/a.jpg']);

    const result = (await service.captain('u1')) as any;

    expect(result.documentStates).toMatchObject({
      identity: 'uploaded',
      license: 'missing',
      'profile-photo': 'pending',
    });
    expect(result.nationalIdEncrypted).toBeUndefined();
    expect(result.nationalIdHash).toBeUndefined();
    expect(result.user).toEqual({ id: 'u1', name: 'Cap' });
    expect(storage.list).toHaveBeenCalledTimes(1);
  });

  it('returns admin captain details with unknown states when storage fails', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({
      userId: 'u1',
      status: 'PENDING',
      nationalIdDocument: 'captains/u1/identity/a.jpg',
      licenseDocument: 'captains/u1/license/b.jpg',
      user: { id: 'u1', name: 'Cap' },
    });
    storage.list.mockRejectedValue(new ServiceUnavailableException('storage unavailable'));

    const result = (await service.captain('u1')) as any;

    expect(result.documentStates).toMatchObject({
      identity: 'unknown',
      license: 'unknown',
      'profile-photo': 'pending',
    });
    expect(result.user).toEqual({ id: 'u1', name: 'Cap' });
  });

  it('lists captains filtered by status', async () => {
    prisma.captainProfile.findMany.mockResolvedValue([]);

    await service.captains({ status: 'PENDING' });

    expect(prisma.captainProfile.findMany).toHaveBeenCalledWith({
      where: { status: 'PENDING' },
      orderBy: { createdAt: 'desc' },
      include: expect.anything(),
    });
  });

  it('lists wallet transactions with filters', async () => {
    prisma.walletTransaction.findMany.mockResolvedValue([]);

    await service.transactions({ type: 'COMMISSION_REFUND', take: 50 });

    expect(prisma.walletTransaction.findMany).toHaveBeenCalledWith({
      where: { type: 'COMMISSION_REFUND' },
      take: 50, skip: 0,
      orderBy: { createdAt: 'desc' },
      include: expect.anything(),
    });
  });

  const assignedOrder = {
    id: 'o1', reference: 'WS-1', clientId: 'c1', captainId: 'capA',
    status: 'ACCEPTED', commission: 20, price: 200, deliveredAt: null, completedAt: null,
  };

  it('counts the trip and qualifies the referral when an admin completes an order', async () => {
    tx.order.findUnique.mockResolvedValue({ ...assignedOrder, status: 'DELIVERED' });
    tx.order.update.mockImplementation(async ({ data }: any) => ({ ...assignedOrder, ...data }));
    tx.captainProfile.update.mockResolvedValue({ totalTrips: 3 });

    await service.updateOrder('o1', { status: 'COMPLETED' }, 'admin1');

    expect(tx.captainProfile.update).toHaveBeenCalledWith({
      where: { userId: 'capA' },
      data: { totalTrips: { increment: 1 } },
    });
    expect(referrals.qualify).toHaveBeenCalledWith(tx, {
      referredCaptainId: 'capA',
      totalTrips: 3,
    });
  });

  it('reassigns a captain: debits the new holder, refunds the previous one', async () => {    tx.order.findUnique.mockResolvedValue({ ...assignedOrder });
    tx.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    tx.wallet.updateMany.mockResolvedValue({ count: 1 });
    tx.order.update.mockImplementation(async ({ data }: any) => ({ ...assignedOrder, ...data }));

    await service.updateOrder('o1', { captainId: 'capB' });

    expect(tx.wallet.updateMany).toHaveBeenCalled();
    const creations = tx.walletTransaction.create.mock.calls.map((call) => call[0].data);
    expect(creations).toHaveLength(2);
    expect(creations).toContainEqual(expect.objectContaining({ userId: 'capB', type: 'ORDER_COMMISSION' }));
    expect(creations).toContainEqual(expect.objectContaining({ userId: 'capA', type: 'COMMISSION_REFUND' }));
    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'o1' },
      data: expect.objectContaining({ captain: { connect: { id: 'capB' } }, status: 'ACCEPTED' }),
    });
  });

  it('applies the promo rate when reassigning to an eligible captain', async () => {
    tx.order.findUnique.mockResolvedValue({ ...assignedOrder });
    tx.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    tx.wallet.updateMany.mockResolvedValue({ count: 1 });
    tx.order.update.mockImplementation(async ({ data }: any) => ({ ...assignedOrder, ...data }));
    tx.pricingSettings.upsert.mockResolvedValue({ commissionPercent: 10 });
    tx.welcomeBonusGrant.findUnique.mockResolvedValueOnce({
      id: 'g1',
      promoEndsAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      promoCommissionPercent: 5,
    });

    await service.updateOrder('o1', { captainId: 'capB' });

    expect(tx.wallet.updateMany.mock.calls[0][0].data.balance.decrement.toString()).toBe('10');
    const update = tx.order.update.mock.calls[0][0].data;
    expect(update.commission.toString()).toBe('10');
    expect(update.commissionPercentApplied.toString()).toBe('5');
    expect(update.welcomeOfferGrantId).toBe('g1');
    // The previous holder is refunded exactly what the order stored.
    const refund = tx.walletTransaction.create.mock.calls.find(
      (call) => call[0].data.type === 'COMMISSION_REFUND',
    );
    expect(refund?.[0].data.amount.toString()).toBe('20');
  });

  it('refunds exactly once when reassigning and cancelling in one call', async () => {
    tx.order.findUnique.mockResolvedValue({ ...assignedOrder });
    tx.order.update.mockImplementation(async ({ data }: any) => ({ ...assignedOrder, ...data }));

    await service.updateOrder('o1', { captainId: 'capB', status: 'CANCELLED' });

    // New captain must not be debited for a cancelled order.
    expect(tx.wallet.updateMany).not.toHaveBeenCalled();
    const creations = tx.walletTransaction.create.mock.calls.map((call) => call[0].data);
    expect(creations).toHaveLength(1);
    expect(creations[0]).toMatchObject({ userId: 'capA', type: 'COMMISSION_REFUND' });
    expect(tx.commissionRefundCase.create).not.toHaveBeenCalled();
    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'o1' },
      data: expect.objectContaining({ status: 'CANCELLED' }),
    });
  });

  it('creates a delayed commission refund case when admin cancels an assigned ACCEPTED order', async () => {
    tx.order.findUnique.mockResolvedValue({ ...assignedOrder });
    tx.order.update.mockImplementation(async ({ data }: any) => ({ ...assignedOrder, ...data }));
    tx.pricingSettings.upsert.mockResolvedValue({ commissionRefundDelayHours: 24 });
    tx.commissionRefundCase.findUnique.mockResolvedValue(null);
    tx.walletTransaction.findFirst.mockResolvedValue({ amount: -20 });
    tx.commissionRefundCase.create.mockResolvedValue({ id: 'crc1' });
    prisma.pricingSettings.upsert.mockResolvedValue({ commissionRefundDelayHours: 24 });

    await service.updateOrder('o1', { status: 'CANCELLED' }, 'admin1');

    expect(tx.commissionRefundCase.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'o1',
        captainId: 'capA',
        source: 'ADMIN_CANCEL',
        status: 'PENDING',
        dueAt: expect.any(Date),
      }),
    });
    expect(tx.commissionRefundCase.create.mock.calls[0][0].data.amount.toString()).toBe('20');
    expect(tx.wallet.update).not.toHaveBeenCalledWith({
      where: { userId: 'capA' },
      data: { balance: { increment: expect.anything() } },
    });
    expect(tx.walletTransaction.create).not.toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 'capA', type: 'COMMISSION_REFUND' }),
    });
  });

  it('returns unassigned orders to SEARCHING_CAPTAIN with a refund', async () => {
    tx.order.findUnique.mockResolvedValue({ ...assignedOrder });
    tx.order.update.mockImplementation(async ({ data }: any) => ({ ...assignedOrder, ...data }));

    await service.updateOrder('o1', { captainId: '' });

    expect(tx.wallet.updateMany).not.toHaveBeenCalled();
    expect(tx.walletTransaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 'capA', type: 'COMMISSION_REFUND' }),
    });
    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'o1' },
      data: expect.objectContaining({ captain: { disconnect: true }, status: 'SEARCHING_CAPTAIN' }),
    });
  });

  it('rejects invalid order statuses', async () => {
    tx.order.findUnique.mockResolvedValue({ ...assignedOrder });

    await expect(service.updateOrder('o1', { status: 'FLYING' })).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(tx.order.update).not.toHaveBeenCalled();
  });

  it('rejects cancelling a COMPLETED order', async () => {
    tx.order.findUnique.mockResolvedValue({ ...assignedOrder, status: 'COMPLETED' });

    await expect(service.updateOrder('o1', { status: 'CANCELLED' })).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.order.update).not.toHaveBeenCalled();
    expect(tx.wallet.update).not.toHaveBeenCalled();
    expect(tx.walletTransaction.create).not.toHaveBeenCalled();
  });

  it('rejects modifying a CANCELLED order', async () => {
    tx.order.findUnique.mockResolvedValue({ ...assignedOrder, status: 'CANCELLED', captainId: null });

    await expect(service.updateOrder('o1', { status: 'ACCEPTED' })).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.order.update).not.toHaveBeenCalled();
  });

  it('rejects cancelling a DELIVERED order for now', async () => {
    tx.order.findUnique.mockResolvedValue({ ...assignedOrder, status: 'DELIVERED' });

    await expect(service.updateOrder('o1', { status: 'CANCELLED' })).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.order.update).not.toHaveBeenCalled();
    expect(tx.walletTransaction.create).not.toHaveBeenCalled();
  });

  it('still allows status-only override on non-terminal orders', async () => {
    tx.order.findUnique.mockResolvedValue({ ...assignedOrder });
    tx.order.update.mockImplementation(async ({ data }: any) => ({ ...assignedOrder, ...data }));

    await service.updateOrder('o1', { status: 'PICKED_UP' });

    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'o1' },
      data: expect.objectContaining({ status: 'PICKED_UP' }),
    });
    expect(tx.walletTransaction.create).not.toHaveBeenCalled();
  });

  it('notifies the captain on suspend and restore with distinct messages', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({ userId: 'cap1', status: 'ACTIVE' });
    prisma.captainProfile.update.mockResolvedValue({ userId: 'cap1', status: 'SUSPENDED' });

    await service.reviewCaptain('cap1', 'SUSPENDED' as any);
    expect(notifications.create).toHaveBeenCalledWith('cap1', 'تم إيقاف حسابك', expect.any(String), 'CAPTAIN', {
      screen: 'CAPTAIN_REVIEW',
      status: 'SUSPENDED',
    });

    prisma.captainProfile.findUnique.mockResolvedValue({ userId: 'cap1', status: 'SUSPENDED' });
    prisma.captainProfile.update.mockResolvedValue({ userId: 'cap1', status: 'ACTIVE' });

    await service.reviewCaptain('cap1', 'ACTIVE' as any);
    expect(notifications.create).toHaveBeenCalledWith('cap1', 'تم استعادة حسابك', expect.any(String), 'CAPTAIN', {
      screen: 'CAPTAIN_REVIEW',
      status: 'ACTIVE',
    });
  });

    it('suspends and restores client accounts', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'c1', role: 'CLIENT' });
    prisma.user.update.mockResolvedValue({ id: 'c1', name: 'Client', suspendedAt: new Date() });
    const owner = {
      id: 'admin1',
      access: { isOwner: true, implicitOwner: false, disabled: false, sections: [] },
    };

    await service.suspendUser('c1', true, owner);
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { suspendedAt: expect.any(Date) },
      select: expect.anything(),
    });

    await service.suspendUser('c1', false, owner);
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { suspendedAt: null },
      select: expect.anything(),
    });
  });

  it('records admin overrides with the admin actor', async () => {
    tx.order.findUnique.mockResolvedValue({ ...assignedOrder });
    tx.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    tx.wallet.updateMany.mockResolvedValue({ count: 1 });
    tx.order.update.mockImplementation(async ({ data }: any) => ({ ...assignedOrder, ...data }));

    await service.updateOrder('o1', { captainId: 'capB' }, 'admin1');

    expect(tx.orderEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'o1', fromStatus: 'ACCEPTED', toStatus: 'ACCEPTED',
        actorId: 'admin1', actorRole: 'ADMIN',
      }),
    });
  });

  it('records admin reassignment and status override events', async () => {
    tx.order.findUnique.mockResolvedValue({ ...assignedOrder, captainId: null, status: 'SEARCHING_CAPTAIN' });
    tx.order.update.mockImplementation(async ({ data }: any) => ({ ...assignedOrder, ...data }));

    await service.updateOrder('o1', { status: 'CANCELLED' }, 'admin1');

    expect(tx.orderEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'o1', fromStatus: 'SEARCHING_CAPTAIN', toStatus: 'CANCELLED',
        actorId: 'admin1', actorRole: 'ADMIN',
      }),
    });
  });

  it('returns the order timeline with actor names', async () => {
    prisma.order.findUnique.mockResolvedValue({ id: 'o1' });
    prisma.orderEvent.findMany.mockResolvedValue([
      { id: 'e1', orderId: 'o1', fromStatus: null, toStatus: 'SEARCHING_CAPTAIN', actorId: 'c1', actorRole: 'CLIENT', note: 'Order created', createdAt: new Date() },
      { id: 'e2', orderId: 'o1', fromStatus: 'SEARCHING_CAPTAIN', toStatus: 'ACCEPTED', actorId: 'capA', actorRole: 'CAPTAIN', note: 'Captain accepted the order', createdAt: new Date() },
    ]);
    prisma.user.findMany.mockResolvedValue([
      { id: 'c1', name: 'Client One' },
      { id: 'capA', name: 'Captain A' },
    ]);

    const events = await service.getOrderEvents('o1');

    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ actorId: 'c1', actorName: 'Client One' });
    expect(events[1]).toMatchObject({ actorId: 'capA', actorName: 'Captain A' });
  });

  it('returns order proofs with captain names and no internal paths', async () => {
    prisma.order.findUnique.mockResolvedValue({ id: 'o1' });
    prisma.orderProof.findMany.mockResolvedValue([
      { id: 'p1', orderId: 'o1', type: 'PICKUP', note: null, capturedById: 'capA', photoPath: 'proofs/o1/x.jpg', createdAt: new Date() },
    ]);
    prisma.user.findMany.mockResolvedValue([{ id: 'capA', name: 'Captain A' }]);

    const proofs = await service.orderProofs('o1');

    expect(proofs).toHaveLength(1);
    expect(proofs[0]).not.toHaveProperty('photoPath');
    expect(proofs[0]).toMatchObject({ type: 'PICKUP', capturedByName: 'Captain A', hasPhoto: true });
  });

  it('filters acknowledgement records and caps pagination at 100', async () => {
    prisma.policyAcknowledgement.findMany.mockResolvedValue([]);

    await service.acknowledgements({
      userId: 'u1', orderId: 'o1', type: 'SENSITIVE_CATEGORY',
      from: '2026-01-01T00:00:00.000Z', to: '2026-01-31T00:00:00.000Z', take: 500, skip: 20,
    });

    expect(prisma.policyAcknowledgement.findMany).toHaveBeenCalledWith({
      where: {
        userId: 'u1', orderId: 'o1', type: 'SENSITIVE_CATEGORY',
        createdAt: { gte: new Date('2026-01-01T00:00:00.000Z'), lte: new Date('2026-01-31T00:00:00.000Z') },
      },
      take: 100, skip: 20, orderBy: { createdAt: 'desc' }, include: expect.anything(),
    });
  });

  it('returns invoice details without its private photo path', async () => {
    prisma.purchaseInvoice.findUnique.mockResolvedValue({
      id: 'invoice1', orderId: 'o1', amount: 120, photoPath: 'proofs/o1/private.png', status: 'SUBMITTED',
    });

    const invoice = await service.orderInvoice('o1');

    expect(invoice).toMatchObject({ id: 'invoice1', hasPhoto: true });
    expect(invoice).not.toHaveProperty('photoPath');
  });

  describe('document and photo serving', () => {
    it('serves a captain document stored with Windows separators from the bucket', async () => {
      prisma.captainProfile.findUnique.mockResolvedValue({ nationalIdDocument: 'captains\\u1\\a.jpg' });

      const file = await service.captainDocument('u1', 'identity');

      expect(storage.get).toHaveBeenCalledWith('captains/u1/a.jpg');
      expect(file.contentType).toBe('image/jpeg');
      expect(file.key).toBe('captains/u1/a.jpg');
    });

    it('serves the motorbike photo through the vehicle-photo document type', async () => {
      prisma.captainProfile.findUnique.mockResolvedValue({ vehiclePhotoDocument: 'captains/u1/bike.jpg' });
      storage.get.mockResolvedValue({ stream: 'stream', contentType: 'image/jpeg', key: 'captains/u1/bike.jpg' });

      const file = await service.captainDocument('u1', 'vehicle-photo');

      expect(storage.get).toHaveBeenCalledWith('captains/u1/bike.jpg');
      expect(file.key).toBe('captains/u1/bike.jpg');
    });

    it('rejects another captain document path', async () => {
      prisma.captainProfile.findUnique.mockResolvedValue({ nationalIdDocument: 'captains\\someone-else\\a.jpg' });

      await expect(service.captainDocument('u1', 'identity')).rejects.toBeInstanceOf(NotFoundException);
      expect(storage.get).not.toHaveBeenCalled();
    });

    it('rejects un-uploaded captain documents', async () => {
      prisma.captainProfile.findUnique.mockResolvedValue({ nationalIdDocument: 'PENDING_UPLOAD' });

      await expect(service.captainDocument('u1', 'identity')).rejects.toBeInstanceOf(NotFoundException);
      expect(storage.get).not.toHaveBeenCalled();
    });

    it('returns 404 when the stored key no longer exists in the bucket', async () => {
      prisma.captainProfile.findUnique.mockResolvedValue({ nationalIdDocument: 'captains/u1/gone.jpg' });
      storage.get.mockResolvedValue(null);

      let caught: any;
      try {
        await service.captainDocument('u1', 'identity');
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(NotFoundException);
      expect(caught.getResponse().message).toContain('يلزم إعادة الرفع');
    });

    describe('commission refund admin actions', () => {
      beforeEach(() => {
        tx.commissionRefundCase.findUnique.mockReset();
        tx.commissionRefundCase.update.mockReset();
        tx.commissionRefundCase.updateMany.mockReset();
        tx.order.findUnique.mockReset();
        tx.wallet.update.mockReset();
        tx.walletTransaction.create.mockReset();
        prisma.commissionRefundCase.findUnique.mockReset();
        prisma.commissionRefundCase.update.mockReset();
      });

      it('refund-now processes a pending case', async () => {
        prisma.commissionRefundCase.findUnique.mockResolvedValue({
          id: 'crc1', orderId: 'o1', captainId: 'cap1', amount: 15, currency: 'EGP', status: 'PENDING',
          order: { id: 'o1', reference: 'WS-1', status: 'CANCELLED' },
        });
        tx.commissionRefundCase.findUnique
          .mockResolvedValueOnce({ status: 'PENDING', walletTransactionId: null, captainId: 'cap1', orderId: 'o1', amount: 15, currency: 'EGP' })
          .mockResolvedValueOnce({ walletTransactionId: null })
          .mockResolvedValueOnce({ id: 'crc1', status: 'REFUNDED', captainId: 'cap1', orderId: 'o1' });
        tx.commissionRefundCase.updateMany.mockResolvedValue({ count: 1 });
        tx.order.findUnique.mockResolvedValue({ status: 'CANCELLED', reference: 'WS-1' });
        tx.wallet.update.mockResolvedValue({});
        tx.walletTransaction.create.mockResolvedValue({ id: 'wt1' });
        tx.commissionRefundCase.update.mockResolvedValue({ id: 'crc1', status: 'REFUNDED', captainId: 'cap1', orderId: 'o1' });

        const result = await service.refundCommissionRefundCaseNow('crc1', 'admin1');

        expect(tx.wallet.update).toHaveBeenCalledWith({ where: { userId: 'cap1' }, data: { balance: { increment: expect.anything() } } });
        expect(tx.walletTransaction.create).toHaveBeenCalledWith({ data: expect.objectContaining({ type: 'COMMISSION_REFUND', orderId: 'o1' }) });
        expect(result).toMatchObject({ status: 'REFUNDED' });
      });

      it('refund-now rejects if order is not CANCELLED', async () => {
        prisma.commissionRefundCase.findUnique.mockResolvedValue({
          id: 'crc1', orderId: 'o1', captainId: 'cap1', amount: 15, currency: 'EGP', status: 'PENDING',
          order: { id: 'o1', reference: 'WS-1', status: 'DELIVERED' },
        });

        await expect(service.refundCommissionRefundCaseNow('crc1', 'admin1')).rejects.toBeInstanceOf(ConflictException);
      });

      it('cancel blocks refunded case and cancels pending case', async () => {
        prisma.commissionRefundCase.findUnique.mockResolvedValue({ id: 'crc1', status: 'REFUNDED' });
        await expect(service.cancelCommissionRefundCase('crc1', 'admin1')).rejects.toBeInstanceOf(ConflictException);

        prisma.commissionRefundCase.findUnique.mockResolvedValue({ id: 'crc2', status: 'PENDING' });
        prisma.commissionRefundCase.update.mockResolvedValue({ id: 'crc2', status: 'CANCELLED', cancelledByAdminId: 'admin1' });
        const result = await service.cancelCommissionRefundCase('crc2', 'admin1');
        expect(result).toMatchObject({ status: 'CANCELLED' });
      });
    });

    it('serves invoice photos stored with Windows separators from proof storage', async () => {
      prisma.purchaseInvoice.findUnique.mockResolvedValue({ photoPath: 'orders\\o1\\invoice\\inv.png' });
      const stream = Readable.from(['png']);
      proofStorage.get.mockResolvedValue({ stream, contentType: 'image/png', key: 'orders/o1/invoice/inv.png' });

      const file = await service.orderInvoicePhoto('o1');

      expect(file.contentType).toBe('image/png');
      expect(file.stream).toBe(stream);
      expect(proofStorage.get).toHaveBeenCalledWith('orders/o1/invoice/inv.png');
    });

    it('returns 404 for legacy or missing invoice photos without crashing', async () => {
      prisma.purchaseInvoice.findUnique.mockResolvedValue({ photoPath: 'proofs/o1/private.png' });

      await expect(service.orderInvoicePhoto('o1')).rejects.toMatchObject({
        response: { message: PROOF_FILE_UNAVAILABLE_MESSAGE },
      });
      expect(proofStorage.get).not.toHaveBeenCalled();

      prisma.purchaseInvoice.findUnique.mockResolvedValue({ photoPath: 'orders/o1/invoice/gone.png' });
      proofStorage.get.mockResolvedValue(null);
      await expect(service.orderInvoicePhoto('o1')).rejects.toMatchObject({
        response: { message: PROOF_FILE_UNAVAILABLE_MESSAGE },
      });
    });

    it('propagates the 503 when proof storage is not configured', async () => {
      prisma.purchaseInvoice.findUnique.mockResolvedValue({ photoPath: 'orders/o1/invoice/inv.png' });
      proofStorage.get.mockRejectedValue(new ServiceUnavailableException('proof storage unavailable'));

      await expect(service.orderInvoicePhoto('o1')).rejects.toBeInstanceOf(ServiceUnavailableException);
    });
  });

  describe('captain advances', () => {
    // Limits now come from PricingSettings (mocked below as the defaults
    // 200 per operation / 400 open total) — the old hardcoded 500 EGP cap is
    // gone, so test amounts must fit the configured settings.
    const advanceInput = {
      kind: 'ADVANCE' as const,
      amount: 150,
      reason: 'Emergency fuel advance',
      idempotencyKey: 'adv-key-1',
    };

    beforeEach(() => {
      prisma.user.findUnique.mockResolvedValue({ id: 'cap1', role: 'CAPTAIN' });
      prisma.pricingSettings.upsert.mockResolvedValue({ manualCreditMaxAmount: 200, advanceMaxOpenTotal: 400 });
      tx.captainAdvance.findUnique.mockResolvedValue(null);
      tx.captainAdvance.aggregate.mockResolvedValue({ _sum: { remainingAmount: null } });
      tx.captainAdvance.create.mockImplementation(async ({ data }: any) => ({ id: 'adv1', ...data }));
      tx.wallet.upsert.mockResolvedValue({});
      tx.wallet.update.mockResolvedValue({});
      tx.walletTransaction.create.mockResolvedValue({ id: 'wt1' });
    });

    it('grants an advance within manualCreditMaxAmount: credits the wallet and records the debt', async () => {
      const advance = await service.createAdvance('cap1', advanceInput, 'admin1');

      expect(advance).toMatchObject({ id: 'adv1', kind: 'ADVANCE', status: 'OPEN', captainId: 'cap1' });
      expect(tx.wallet.update).toHaveBeenCalledWith({
        where: { userId: 'cap1' },
        data: { balance: { increment: expect.anything() } },
      });
      expect(tx.wallet.update.mock.calls[0][0].data.balance.increment.toFixed(2)).toBe('150.00');
      expect(tx.captainAdvance.create.mock.calls[0][0].data.status).toBe('OPEN');
      expect(tx.captainAdvance.create.mock.calls[0][0].data.remainingAmount.toFixed(2)).toBe('150.00');
      expect(tx.walletTransaction.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ userId: 'cap1', advanceId: 'adv1', type: 'ADVANCE' }),
      });
      expect(tx.walletTransaction.create.mock.calls[0][0].data.amount.toFixed(2)).toBe('150.00');
    });

    it('does not apply the captain self-request eligibility rules to admin grants', async () => {
      prisma.pricingSettings.upsert.mockResolvedValue({
        manualCreditMaxAmount: 200,
        advanceMaxOpenTotal: 400,
        advanceMinCompletedTrips: 35,
        advanceRequiresTopUp: true,
      });

      const advance = await service.createAdvance('cap1', advanceInput, 'admin1');

      expect(advance).toMatchObject({ id: 'adv1' });
      expect(prisma.order.count).not.toHaveBeenCalled();
      expect(prisma.topUp?.count).not.toHaveBeenCalled();
    });

    it('rejects an advance above the configured manualCreditMaxAmount', async () => {
      await expect(service.createAdvance('cap1', { ...advanceInput, amount: 200.01 }, 'admin1'))
        .rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(tx.wallet.update).not.toHaveBeenCalled();
    });

    it('caps a runaway manualCreditMaxAmount at the absolute safety ceiling', async () => {
      prisma.pricingSettings.upsert.mockResolvedValue({ manualCreditMaxAmount: 9000, advanceMaxOpenTotal: 9000 });

      await expect(service.createAdvance('cap1', { ...advanceInput, amount: 5000.01 }, 'admin1'))
        .rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(tx.captainAdvance.create).not.toHaveBeenCalled();
    });

    it('rejects when outstanding debt would exceed advanceMaxOpenTotal', async () => {
      tx.captainAdvance.aggregate.mockResolvedValue({ _sum: { remainingAmount: 300 } });

      // 300 open + 150 requested = 450 > the configured 400 open total.
      await expect(service.createAdvance('cap1', { ...advanceInput, amount: 150 }, 'admin1'))
        .rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(tx.wallet.update).not.toHaveBeenCalled();
    });

    it('returns the existing advance for a matching idempotency replay', async () => {
      tx.captainAdvance.findUnique.mockResolvedValue({
        id: 'adv-existing', captainId: 'cap1', kind: 'ADVANCE', amount: 150,
      });

      const replay = await service.createAdvance('cap1', advanceInput, 'admin1');

      expect(replay).toMatchObject({ id: 'adv-existing' });
      expect(tx.wallet.update).not.toHaveBeenCalled();
      expect(tx.captainAdvance.create).not.toHaveBeenCalled();
    });
  });

  describe('advance request approval', () => {
    const pendingRequest = {
      id: 'req1',
      captainId: 'cap1',
      amount: 150,
      reason: 'Emergency fuel advance',
      status: 'PENDING',
      currency: 'EGP',
    };

    beforeEach(() => {
      prisma.user.findUnique.mockResolvedValue({ id: 'cap1', role: 'CAPTAIN' });
      prisma.pricingSettings.upsert.mockResolvedValue({ manualCreditMaxAmount: 200, advanceMaxOpenTotal: 400 });
      tx.captainAdvance.findUnique.mockResolvedValue(null);
      tx.captainAdvance.aggregate.mockResolvedValue({ _sum: { remainingAmount: null } });
      tx.captainAdvance.create.mockImplementation(async ({ data }: any) => ({ id: 'adv1', ...data }));
      tx.wallet.upsert.mockResolvedValue({});
      tx.wallet.update.mockResolvedValue({});
      tx.walletTransaction.create.mockResolvedValue({ id: 'wt1' });
      tx.advanceRequest.updateMany.mockResolvedValue({ count: 1 });
      tx.advanceRequest.findUnique.mockResolvedValue(pendingRequest);
      tx.advanceRequest.update.mockImplementation(async ({ data }: any) => ({ ...pendingRequest, status: 'APPROVED', ...data }));
      prisma.advanceRequest.findUnique.mockResolvedValue(pendingRequest);
      prisma.advanceRequest.updateMany.mockResolvedValue({ count: 1 });
      prisma.advanceRequest.findMany.mockResolvedValue([]);
    });

    it('approves a pending request: reserves it, grants the advance and links it back', async () => {
      const approved = await service.approveAdvanceRequest('req1', 'admin1', { note: 'ok' });

      expect(tx.advanceRequest.updateMany).toHaveBeenCalledWith({
        where: { id: 'req1', status: 'PENDING' },
        data: expect.objectContaining({ status: 'APPROVED', reviewedByAdminId: 'admin1', adminNote: 'ok' }),
      });
      expect(tx.captainAdvance.create.mock.calls[0][0].data.idempotencyKey).toBe('advreq_req1');
      expect(tx.advanceRequest.update).toHaveBeenCalledWith({
        where: { id: 'req1' },
        data: { advanceId: 'adv1' },
      });
      expect(approved).toMatchObject({ id: 'req1', advanceId: 'adv1' });
    });

    it('grants the advance inside the approval transaction, never a nested one', async () => {
      await service.approveAdvanceRequest('req1', 'admin1', {});

      // Only the approval opens a transaction; createAdvance reuses it via
      // its external-tx parameter.
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('refuses a concurrent second approval once the request is no longer pending', async () => {
      tx.advanceRequest.updateMany.mockResolvedValue({ count: 0 });
      tx.advanceRequest.findUnique.mockResolvedValue({ ...pendingRequest, status: 'APPROVED' });

      await expect(service.approveAdvanceRequest('req1', 'admin1', {})).rejects.toBeInstanceOf(ConflictException);
      expect(tx.captainAdvance.create).not.toHaveBeenCalled();
      expect(tx.advanceRequest.update).not.toHaveBeenCalled();
    });

    it('404s when the request does not exist', async () => {
      tx.advanceRequest.updateMany.mockResolvedValue({ count: 0 });
      tx.advanceRequest.findUnique.mockResolvedValue(null);

      await expect(service.approveAdvanceRequest('missing', 'admin1', {})).rejects.toBeInstanceOf(NotFoundException);
      expect(tx.captainAdvance.create).not.toHaveBeenCalled();
    });

    it('fails the whole approval when limits are exceeded at approval time', async () => {
      prisma.pricingSettings.upsert.mockResolvedValue({ manualCreditMaxAmount: 100, advanceMaxOpenTotal: 400 });

      await expect(service.approveAdvanceRequest('req1', 'admin1', {})).rejects.toBeInstanceOf(UnprocessableEntityException);
      // The reserve step ran, but nothing may link an advance to the request;
      // in the real database the failed transaction rolls the reserve back
      // and the request stays PENDING.
      expect(tx.captainAdvance.create).not.toHaveBeenCalled();
      expect(tx.advanceRequest.update).not.toHaveBeenCalled();
    });

    it('rejects a pending request with a reason and notifies the captain', async () => {
      const rejected = await service.rejectAdvanceRequest('req1', 'admin1', { reason: 'Too much debt' });

      expect(prisma.advanceRequest.updateMany).toHaveBeenCalledWith({
        where: { id: 'req1', status: 'PENDING' },
        data: expect.objectContaining({ status: 'REJECTED', reviewedByAdminId: 'admin1', adminNote: 'Too much debt' }),
      });
      expect(notifications.create).toHaveBeenCalledWith(
        'cap1',
        expect.any(String),
        expect.stringContaining('Too much debt'),
        'PAYMENT',
        expect.objectContaining({ requestId: 'req1' }),
      );
      expect(rejected).toMatchObject({ id: 'req1' });
    });

    it('refuses to reject a request that is no longer pending', async () => {
      prisma.advanceRequest.findUnique.mockResolvedValue({ ...pendingRequest, status: 'REJECTED' });

      await expect(service.rejectAdvanceRequest('req1', 'admin1', { reason: 'x' })).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.advanceRequest.updateMany).not.toHaveBeenCalled();
    });

    it('lists advance requests with filters', async () => {
      await service.advanceRequests({ status: 'PENDING', captainId: 'cap1' });

      expect(prisma.advanceRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { captainId: 'cap1', status: 'PENDING' } }),
      );
    });

    it('returns the captain balance and open advance debt from the list API', async () => {
      prisma.advanceRequest.findMany.mockResolvedValue([
        {
          id: 'req1', captainId: 'cap1', amount: 150, status: 'PENDING',
          captain: {
            id: 'cap1', name: 'Captain One', email: 'cap@example.com', phone: null,
            wallet: { balance: 250 },
            advances: [{ remainingAmount: 100 }, { remainingAmount: 50 }],
            _count: { captainOrders: 12, topUps: 3 },
          },
        },
      ]);

      const rows = await service.advanceRequests({});

      expect(prisma.advanceRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: {
            captain: {
              select: {
                id: true, name: true, email: true, phone: true,
                wallet: { select: { balance: true } },
                advances: { where: { status: 'OPEN' }, select: { remainingAmount: true } },
                _count: {
                  select: {
                    captainOrders: { where: { status: { in: ['DELIVERED', 'COMPLETED'] } } },
                    topUps: { where: { status: 'SUCCEEDED' } },
                  },
                },
              },
            },
          },
        }),
      );
      expect(rows[0].captain).toMatchObject({
        walletBalance: 250,
        openAdvanceTotal: 150,
        completedTrips: 12,
        successfulTopUps: 3,
      });
    });
  });

  describe('suspendUser', () => {
    const access = (
      isOwner: boolean,
      sections: Array<{ section: AdminSection; level: 'VIEW' | 'EDIT' }> = [],
    ) => ({ isOwner, implicitOwner: false, disabled: false, sections });

    it('404s for a missing target', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(
        service.suspendUser('missing', true, { id: 'a1', access: access(true) }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('denies a non-owner suspending any admin (implicit or explicit)', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'admin2', role: 'ADMIN' });

      await expect(
        service.suspendUser('admin2', true, {
          id: 'a1',
          access: access(false, [
            { section: 'CAPTAINS', level: 'EDIT' },
            { section: 'SUPPORT', level: 'EDIT' },
          ]),
        }),
      ).rejects.toMatchObject({ response: { code: 'ADMIN_TARGET_OWNER_ONLY' } });
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('lets the owner suspend another admin', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'admin2', role: 'ADMIN' });
      prisma.user.update.mockResolvedValue({
        id: 'admin2',
        name: 'Admin Two',
        suspendedAt: new Date(),
      });

      await service.suspendUser('admin2', true, { id: 'a1', access: access(true) });

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'admin2' },
        data: { suspendedAt: expect.any(Date) },
        select: { id: true, name: true, suspendedAt: true },
      });
    });

    it('never lets an owner suspend themselves', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'owner', role: 'ADMIN' });

      await expect(
        service.suspendUser('owner', true, { id: 'owner', access: access(true) }),
      ).rejects.toMatchObject({ response: { code: 'ADMIN_SELF_SUSPEND' } });
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('requires CAPTAINS/EDIT for a captain target', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'cap', role: 'CAPTAIN' });
      prisma.user.update.mockResolvedValue({ id: 'cap', name: 'Cap', suspendedAt: new Date() });

      await service.suspendUser('cap', true, {
        id: 'a1',
        access: access(false, [{ section: 'CAPTAINS', level: 'EDIT' }]),
      });
      expect(prisma.user.update).toHaveBeenCalled();

      prisma.user.update.mockClear();
      await expect(
        service.suspendUser('cap', true, {
          id: 'a1',
          access: access(false, [{ section: 'CAPTAINS', level: 'VIEW' }]),
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        service.suspendUser('cap', true, {
          id: 'a1',
          access: access(false, [{ section: 'SUPPORT', level: 'EDIT' }]),
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('requires SUPPORT/EDIT for a client target', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'client', role: 'CLIENT' });
      prisma.user.update.mockResolvedValue({ id: 'client', name: 'Client', suspendedAt: new Date() });

      await service.suspendUser('client', true, {
        id: 'a1',
        access: access(false, [{ section: 'SUPPORT', level: 'EDIT' }]),
      });
      expect(prisma.user.update).toHaveBeenCalled();

      prisma.user.update.mockClear();
      await expect(
        service.suspendUser('client', true, {
          id: 'a1',
          access: access(false, [{ section: 'CAPTAINS', level: 'EDIT' }]),
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });
});
