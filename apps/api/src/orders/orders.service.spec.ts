import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { OrderStatus, PolicyAcknowledgementType, PurchaseInvoiceStatus, ShipmentCategory, UserRole } from '@prisma/client';
import { Readable } from 'stream';
import { NotificationsService } from '../notifications/notifications.service';
import { OrderEventsService } from '../order-events/order-events.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.module';
import { OrdersService } from './orders.service';
import { DEFAULT_ORDER_AUTO_COMPLETE_MINUTES, resolveOrderAutoCompleteMinutes } from './orders.constants';
import { ChatService } from '../firebase/chat.service';
import { PROOF_FILE_UNAVAILABLE_MESSAGE } from '../storage/object-storage';

describe('OrdersService wallet rules', () => {
  const tx = {
    order: { findUnique: jest.fn(), updateMany: jest.fn(), update: jest.fn(), create: jest.fn() },
    orderEvent: { create: jest.fn().mockResolvedValue({ id: 'e1' }) },
    orderProof: { findFirst: jest.fn(), create: jest.fn() },
    orderSkip: { deleteMany: jest.fn(), upsert: jest.fn() },
    purchaseInvoice: { findUnique: jest.fn(), create: jest.fn(), updateMany: jest.fn() },
    captainProfile: { findUnique: jest.fn(), update: jest.fn() },
    pricingSettings: { upsert: jest.fn() },
    welcomeBonusGrant: { findUnique: jest.fn() },
    wallet: { updateMany: jest.fn(), update: jest.fn() },
    walletTransaction: { create: jest.fn(), findFirst: jest.fn() },
    user: { findUnique: jest.fn() },
    commissionRefundCase: { create: jest.fn(), findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
  };
  const prisma = {
    $transaction: jest.fn(async (callback: any) => callback(tx)),
    order: { findUnique: jest.fn(), findFirst: jest.fn(), updateMany: jest.fn(), update: jest.fn(), findMany: jest.fn() },
    orderEvent: { findMany: jest.fn() },
    orderProof: { findFirst: jest.fn(), create: jest.fn(), findUnique: jest.fn(), findMany: jest.fn() },
    orderSkip: { upsert: jest.fn() },
    purchaseInvoice: { findUnique: jest.fn() },
    pricingSettings: { upsert: jest.fn() },
    captainProfile: { findUnique: jest.fn(), update: jest.fn() },
    wallet: { findUnique: jest.fn() },
    welcomeBonusGrant: { findUnique: jest.fn() },
    user: { findUnique: jest.fn() },
    commissionRefundCase: { create: jest.fn(), findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
  };
  const redis = { nearbyCaptains: jest.fn(), updateCaptainLocation: jest.fn() };
  const notifications = { create: jest.fn().mockResolvedValue({ id: 'n1' }) };
  const policies = { hasAcknowledgement: jest.fn().mockResolvedValue({ id: 'ack1' }) };
  const chat = { createChatForOrder: jest.fn(), closeChatForOrder: jest.fn(), reassignChat: jest.fn() };
  const fcm = {
    sendTripAlert: jest.fn().mockResolvedValue(true),
    notifyEligibleCaptains: jest.fn().mockResolvedValue(0),
    cancelTripAlert: jest.fn().mockResolvedValue(undefined),
    registerFcmToken: jest.fn().mockResolvedValue(undefined),
    clearFcmToken: jest.fn().mockResolvedValue(undefined),
    notifyUser: jest.fn().mockResolvedValue(undefined),
  };
  const orderEvents = new OrderEventsService(prisma as unknown as PrismaService);
  const storage = { get: jest.fn(), put: jest.fn(), delete: jest.fn(), exists: jest.fn(), list: jest.fn() };
  const proofStorage = { get: jest.fn(), put: jest.fn(), delete: jest.fn(), exists: jest.fn(), list: jest.fn() };

  const service = new OrdersService(
    prisma as unknown as PrismaService,
    redis as unknown as RedisService,
    notifications as unknown as NotificationsService,
    orderEvents,
    policies as any,
    chat as any,
    fcm as any,
    storage as any,
    proofStorage as any,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.PUBLIC_API_URL;
    prisma.$transaction.mockImplementation(async (callback: any) => callback(tx));
    tx.pricingSettings.upsert.mockResolvedValue({ minimumWalletBalance: 0, commissionPercent: 10 });
    tx.welcomeBonusGrant.findUnique.mockResolvedValue(null);
    prisma.welcomeBonusGrant.findUnique.mockResolvedValue(null);
    prisma.pricingSettings.upsert.mockResolvedValue({ basePrice: 30, pricePerKm: 8, commissionPercent: 10, minimumWalletBalance: 0, disabledCategories: [], minRadiusKm: 2, maxRadiusKm: 15 });
    prisma.user.findUnique.mockResolvedValue({ phone: '+201000000000' });
    tx.user.findUnique.mockResolvedValue({ phone: '+201000000000' });
    policies.hasAcknowledgement.mockResolvedValue({ id: 'ack1' });
  });

  const acceptedOrder = {
    id: 'o1',
    reference: 'WS-1',
    clientId: 'client1',
    captainId: 'cap1',
    status: 'ACCEPTED',
    category: ShipmentCategory.PURCHASES,
    commission: 15,
    price: 150,
  };

  it('reserves commission atomically when a captain accepts', async () => {
    tx.order.findUnique
      .mockResolvedValueOnce({ id: 'o1', status: 'SEARCHING_CAPTAIN', captainId: null, commission: 15, price: 150 })
      .mockResolvedValueOnce({ ...acceptedOrder, status: 'ACCEPTED' });
    tx.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    tx.wallet.updateMany.mockResolvedValue({ count: 1 });
    tx.order.updateMany.mockResolvedValue({ count: 1 });

    await service.accept('o1', 'cap1');

    expect(tx.wallet.updateMany).toHaveBeenCalled();
    expect(tx.walletTransaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 'cap1', type: 'ORDER_COMMISSION' }),
    });
    expect(tx.orderSkip.deleteMany).toHaveBeenCalledWith({ where: { orderId: 'o1' } });
    expect(notifications.create).toHaveBeenCalledWith(
      'client1',
      expect.any(String),
      expect.any(String),
      'ORDER',
      { orderId: 'o1' },
    );
  });

  it('rejects acceptance with insufficient wallet balance', async () => {
    tx.order.findUnique.mockResolvedValue({ id: 'o1', status: 'SEARCHING_CAPTAIN', captainId: null, commission: 50, price: 500 });
    tx.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    tx.wallet.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.accept('o1', 'cap1')).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(tx.order.updateMany).not.toHaveBeenCalled();
  });

  it('blocks a captain without current terms before touching the wallet', async () => {
    tx.order.findUnique.mockResolvedValue({ id: 'o1', status: 'SEARCHING_CAPTAIN', captainId: null, commission: 15, category: 'PACKAGE' });
    tx.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    policies.hasAcknowledgement.mockResolvedValueOnce(null);

    await expect(service.accept('o1', 'cap1')).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'ACK_REQUIRED', type: PolicyAcknowledgementType.TERMS_CAPTAIN }),
    });
    expect(tx.wallet.updateMany).not.toHaveBeenCalled();
    expect(tx.walletTransaction.create).not.toHaveBeenCalled();
  });

  it('blocks a sensitive-category order without its order-scoped acknowledgement', async () => {
    tx.order.findUnique.mockResolvedValue({ id: 'o1', status: 'SEARCHING_CAPTAIN', captainId: null, commission: 15, category: ShipmentCategory.FOOD });
    tx.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    policies.hasAcknowledgement.mockResolvedValueOnce({ id: 'terms' }).mockResolvedValueOnce(null);

    await expect(service.accept('o1', 'cap1')).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'ACK_REQUIRED', type: PolicyAcknowledgementType.SENSITIVE_CATEGORY }),
    });
    expect(tx.wallet.updateMany).not.toHaveBeenCalled();
  });

  it('reports a conflict when the order was taken between feed and accept', async () => {
    tx.order.findUnique.mockResolvedValue({ id: 'o1', status: 'SEARCHING_CAPTAIN', captainId: null, commission: 15, category: 'PACKAGE' });
    tx.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    tx.wallet.updateMany.mockResolvedValue({ count: 1 });
    tx.order.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.accept('o1', 'cap1')).rejects.toBeInstanceOf(ConflictException);
    expect(tx.walletTransaction.create).not.toHaveBeenCalled();
  });

  describe('available orders feed', () => {
    it('returns only orders inside the captain radius with the distance attached', async () => {
      prisma.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE', isOnline: true, serviceRadiusKm: 5 });
      prisma.captainProfile.update.mockResolvedValue({});
      prisma.order.findMany.mockResolvedValue([
        { id: 'near', pickupLatitude: 30.05, pickupLongitude: 31.24 },
        { id: 'far', pickupLatitude: 30.3, pickupLongitude: 31.5 },
      ]);

      const result = await service.available('cap1', 30.0444, 31.2357);

      expect(prisma.order.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({
          captainId: null,
          skips: { none: { captainId: 'cap1' } },
          status: { in: ['PENDING', 'SEARCHING_CAPTAIN'] },
        }),
      }));
      expect(result.map((order: any) => order.id)).toEqual(['near']);
      expect(result[0].distanceToPickupKm).toBeLessThan(5);
      expect(prisma.captainProfile.update).toHaveBeenCalledWith(expect.objectContaining({
        where: { userId: 'cap1' },
        data: expect.objectContaining({ lastLat: 30.0444, lastLng: 31.2357 }),
      }));
    });

    it('returns an empty feed while the captain is offline', async () => {
      prisma.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE', isOnline: false, serviceRadiusKm: 10 });

      await expect(service.available('cap1', 30, 31)).resolves.toEqual([]);
      expect(prisma.order.findMany).not.toHaveBeenCalled();
    });

    it('returns no orders when the wallet is below the configured minimum', async () => {
      prisma.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE', isOnline: true, serviceRadiusKm: 10 });
      prisma.wallet.findUnique.mockResolvedValue({ balance: 49 });
      prisma.pricingSettings.upsert.mockResolvedValue({ minimumWalletBalance: 50, minRadiusKm: 2, maxRadiusKm: 15 });
      prisma.captainProfile.update.mockResolvedValue({});

      await expect(service.available('cap1', 30, 31)).resolves.toEqual([]);
      expect(prisma.order.findMany).not.toHaveBeenCalled();
    });

    it('blocks captains whose account is not approved', async () => {
      prisma.captainProfile.findUnique.mockResolvedValue({ status: 'PENDING', isOnline: true, serviceRadiusKm: 10 });

      await expect(service.available('cap1', 30, 31)).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.order.findMany).not.toHaveBeenCalled();
    });

    it('falls back to the configured maximum radius when the captain has none', async () => {
      prisma.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE', isOnline: true, serviceRadiusKm: 0 });
      prisma.captainProfile.update.mockResolvedValue({});
      prisma.order.findMany.mockResolvedValue([{ id: 'mid', pickupLatitude: 30.09, pickupLongitude: 31.29 }]);

      const result = await service.available('cap1', 30.0444, 31.2357);

      expect(result.map((order: any) => order.id)).toEqual(['mid']);
    });
  });

  describe('skipping orders', () => {
    it('records a skip idempotently for an available order', async () => {
      prisma.order.findUnique.mockResolvedValue({ id: 'o1', captainId: null, status: 'SEARCHING_CAPTAIN' });
      prisma.orderSkip.upsert.mockResolvedValue({ id: 's1' });

      await expect(service.skip('o1', 'cap1')).resolves.toEqual({ skipped: true });
      expect(prisma.orderSkip.upsert).toHaveBeenCalledWith({
        where: { orderId_captainId: { orderId: 'o1', captainId: 'cap1' } },
        update: {},
        create: { orderId: 'o1', captainId: 'cap1' },
      });
    });

    it('cannot skip an order that was already taken', async () => {
      prisma.order.findUnique.mockResolvedValue({ id: 'o1', captainId: 'cap2', status: 'ACCEPTED' });

      await expect(service.skip('o1', 'cap1')).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.orderSkip.upsert).not.toHaveBeenCalled();
    });

    it('cannot skip an unknown order', async () => {
      prisma.order.findUnique.mockResolvedValue(null);

      await expect(service.skip('missing', 'cap1')).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.orderSkip.upsert).not.toHaveBeenCalled();
    });
  });

  describe('server-side expiry of stale searches', () => {
    it('cancels an expired search with a SYSTEM event and a client notification', async () => {
      prisma.order.findMany.mockResolvedValue([
        { id: 'o1', reference: 'WS-9', clientId: 'client1', status: 'SEARCHING_CAPTAIN' },
      ]);
      tx.order.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.expireStaleSearches();

      expect(result).toEqual({ checked: 1, expired: 1 });
      expect(tx.order.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ id: 'o1', captainId: null }),
        data: { status: 'CANCELLED' },
      }));
      expect(tx.orderEvent.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ actorRole: 'SYSTEM' }),
      }));
      expect(notifications.create).toHaveBeenCalledWith(
        'client1',
        expect.any(String),
        expect.any(String),
        'ORDER',
        { orderId: 'o1' },
      );
    });

    it('ignores orders another cycle already cancelled', async () => {
      prisma.order.findMany.mockResolvedValue([
        { id: 'o1', reference: 'WS-9', clientId: 'client1', status: 'SEARCHING_CAPTAIN' },
      ]);
      tx.order.updateMany.mockResolvedValue({ count: 0 });

      const result = await service.expireStaleSearches();

      expect(result.expired).toBe(0);
      expect(tx.orderEvent.create).not.toHaveBeenCalled();
      expect(notifications.create).not.toHaveBeenCalled();
    });
  });

  it('requires a client category acknowledgement before creating a sensitive order', async () => {
    policies.hasAcknowledgement.mockResolvedValueOnce(null);
    await expect(service.create('client1', {
      pickupLabel: 'A', pickupLatitude: 30, pickupLongitude: 31,
      deliveryLabel: 'B', deliveryLatitude: 30.1, deliveryLongitude: 31.1,
      category: ShipmentCategory.MEDICINES, description: 'Medicine', recipientName: 'R', recipientPhone: '+201000000000',
    })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'ACK_REQUIRED', type: PolicyAcknowledgementType.SENSITIVE_CATEGORY }),
    });
    expect(tx.order.create).not.toHaveBeenCalled();
  });

  it('rejects a temporarily disabled category before quoting', async () => {
    prisma.pricingSettings.upsert.mockResolvedValue({ disabledCategories: [ShipmentCategory.FOOD] });
    await expect(service.create('client1', {
      pickupLabel: 'A', pickupLatitude: 30, pickupLongitude: 31,
      deliveryLabel: 'B', deliveryLatitude: 30.1, deliveryLongitude: 31.1,
      category: ShipmentCategory.FOOD, description: 'Groceries', recipientName: 'R', recipientPhone: '+201000000000',
    })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.pricingSettings.upsert).toHaveBeenCalledTimes(1);
  });

  it('lets a client cancel an unassigned order with no money movement', async () => {
    tx.order.findUnique.mockResolvedValue({ id: 'o1', clientId: 'client1', captainId: null, status: 'SEARCHING_CAPTAIN' });
    tx.order.update.mockResolvedValue({ id: 'o1', status: 'CANCELLED' });

    await service.cancel('o1', 'client1');

    expect(tx.order.update).toHaveBeenCalledWith({ where: { id: 'o1' }, data: { status: 'CANCELLED' } });
    expect(tx.wallet.update).not.toHaveBeenCalled();
    expect(tx.walletTransaction.create).not.toHaveBeenCalled();
  });

  it('creates a delayed commission refund case when a client cancels after accept', async () => {
    tx.order.findUnique.mockResolvedValue({ ...acceptedOrder });
    tx.order.update.mockResolvedValue({ ...acceptedOrder, status: 'CANCELLED' });
    tx.pricingSettings.upsert.mockResolvedValue({ minimumWalletBalance: 0, commissionRefundDelayHours: 24 });
    tx.commissionRefundCase.findUnique.mockResolvedValue(null);
    tx.walletTransaction.findFirst.mockResolvedValue({ amount: -15 });
    tx.commissionRefundCase.create.mockResolvedValue({ id: 'crc1' });

    await service.cancel('o1', 'client1');

    expect(tx.commissionRefundCase.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'o1',
        captainId: 'cap1',
        source: 'CLIENT_CANCEL',
        status: 'PENDING',
        dueAt: expect.any(Date),
      }),
    });
    expect(tx.commissionRefundCase.create.mock.calls[0][0].data.amount.toString()).toBe('15');
    expect(tx.wallet.update).not.toHaveBeenCalled();
    expect(tx.walletTransaction.create).not.toHaveBeenCalled();
    expect(notifications.create).toHaveBeenCalledWith('cap1', expect.any(String), expect.any(String), 'ORDER', expect.objectContaining({
      orderId: 'o1',
      dueAt: expect.any(String),
    }));
  });

  it('blocks client cancellation after pickup', async () => {
    tx.order.findUnique.mockResolvedValue({ ...acceptedOrder, status: 'PICKED_UP' });

    await expect(service.cancel('o1', 'client1')).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(tx.order.update).not.toHaveBeenCalled();
  });

  it('lets a captain release an order back to the pool with immediate refund by default', async () => {
    tx.order.findUnique.mockResolvedValue({ ...acceptedOrder });
    tx.pricingSettings.upsert.mockResolvedValue({ captainReleaseRefundDelayed: false, commissionRefundDelayHours: 24 });
    tx.order.update.mockResolvedValue({ ...acceptedOrder, captainId: null, status: 'SEARCHING_CAPTAIN' });

    await service.release('o1', 'cap1');

    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'o1' },
      data: { captainId: null, status: 'SEARCHING_CAPTAIN', acceptedAt: null },
    });
    expect(tx.walletTransaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 'cap1', type: 'COMMISSION_REFUND' }),
    });
    expect(tx.commissionRefundCase.create).not.toHaveBeenCalled();
  });

  it('creates a delayed refund case when captain release delay is enabled', async () => {
    tx.order.findUnique.mockResolvedValue({ ...acceptedOrder });
    tx.pricingSettings.upsert.mockResolvedValue({ captainReleaseRefundDelayed: true, commissionRefundDelayHours: 12 });
    tx.order.update.mockResolvedValue({ ...acceptedOrder, captainId: null, status: 'SEARCHING_CAPTAIN' });
    tx.commissionRefundCase.findUnique.mockResolvedValue(null);
    tx.walletTransaction.findFirst.mockResolvedValue({ amount: -15 });
    tx.commissionRefundCase.create.mockResolvedValue({ id: 'crc1' });

    await service.release('o1', 'cap1');

    expect(tx.commissionRefundCase.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'o1',
        captainId: 'cap1',
        source: 'CAPTAIN_RELEASE',
        status: 'PENDING',
        dueAt: expect.any(Date),
      }),
    });
    expect(tx.walletTransaction.create).not.toHaveBeenCalledWith({
      data: expect.objectContaining({ type: 'COMMISSION_REFUND' }),
    });
  });

  it('uses actual ORDER_COMMISSION amount for refund case even if commissionPercent changed later', async () => {
    tx.order.findUnique.mockResolvedValue({ ...acceptedOrder, commission: 999 });
    tx.order.update.mockResolvedValue({ ...acceptedOrder, status: 'CANCELLED' });
    tx.pricingSettings.upsert.mockResolvedValue({ minimumWalletBalance: 0, commissionRefundDelayHours: 24 });
    tx.commissionRefundCase.findUnique.mockResolvedValue(null);
    tx.walletTransaction.findFirst.mockResolvedValue({ amount: -15 });
    tx.commissionRefundCase.create.mockResolvedValue({ id: 'crc1' });

    await service.cancel('o1', 'client1');

    expect(tx.commissionRefundCase.create.mock.calls[0][0].data.amount.toString()).toBe('15');
  });

  it('does not create a duplicate commission refund case for same order/captain/source', async () => {
    tx.order.findUnique.mockResolvedValue({ ...acceptedOrder });
    tx.order.update.mockResolvedValue({ ...acceptedOrder, status: 'CANCELLED' });
    tx.pricingSettings.upsert.mockResolvedValue({ minimumWalletBalance: 0, commissionRefundDelayHours: 24 });
    tx.commissionRefundCase.findUnique.mockResolvedValue({ id: 'existing-case' });

    await service.cancel('o1', 'client1');

    expect(tx.commissionRefundCase.create).not.toHaveBeenCalled();
  });

  it('blocks captain release after pickup', async () => {
    tx.order.findUnique.mockResolvedValue({ ...acceptedOrder, status: 'ON_THE_WAY' });

    await expect(service.release('o1', 'cap1')).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('finalizes commission on completion without further wallet movement', async () => {
    tx.order.updateMany.mockResolvedValue({ count: 1 });
    tx.order.findUnique.mockResolvedValue({ ...acceptedOrder, status: 'COMPLETED' });

    await service.complete('o1', 'client1');

    expect(tx.captainProfile.update).toHaveBeenCalledWith({
      where: { userId: 'cap1' },
      data: { totalTrips: { increment: 1 } },
    });
    // Held commission becomes revenue: no credit back to the captain.
    expect(tx.wallet.update).not.toHaveBeenCalled();
    expect(notifications.create).toHaveBeenCalledWith('cap1', expect.any(String), expect.any(String), 'ORDER', {
      orderId: 'o1',
    });
  });

  it('qualifies the captain referral inside the completion transaction', async () => {
    const referrals = {
      qualify: jest.fn().mockResolvedValue({ status: 'qualified', paidRewardIds: [] }),
    };
    (service as any).referrals = referrals;
    tx.order.updateMany.mockResolvedValue({ count: 1 });
    tx.order.findUnique.mockResolvedValue({ ...acceptedOrder, status: 'COMPLETED' });
    tx.captainProfile.update.mockResolvedValue({ totalTrips: 3 });

    await service.complete('o1', 'client1');

    expect(referrals.qualify).toHaveBeenCalledWith(tx, {
      referredCaptainId: 'cap1',
      totalTrips: 3,
    });

    delete (service as any).referrals;
  });

  it('only completes delivered orders', async () => {
    tx.order.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.complete('o1', 'client1')).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('auto-completes due delivered orders once with a system event', async () => {
    prisma.order.findMany.mockResolvedValue([{ id: 'o1' }, { id: 'o2' }]);
    tx.order.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    tx.order.findUnique.mockResolvedValue({ ...acceptedOrder, status: 'COMPLETED' });

    const result = await service.autoCompleteDeliveredOrders();

    expect(result).toEqual({ checked: 2, completed: 1 });
    expect(tx.order.updateMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: expect.objectContaining({ id: 'o1', status: 'DELIVERED' }),
        data: expect.objectContaining({ status: 'COMPLETED', completedAt: expect.any(Date) }),
      }),
    );
    expect(tx.captainProfile.update).toHaveBeenCalledTimes(1);
    expect(tx.captainProfile.update).toHaveBeenCalledWith({
      where: { userId: 'cap1' },
      data: { totalTrips: { increment: 1 } },
    });
    expect(tx.orderEvent.create).toHaveBeenCalledTimes(1);
    expect(tx.orderEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'o1', fromStatus: 'DELIVERED', toStatus: 'COMPLETED', actorId: null, actorRole: 'SYSTEM',
      }),
    });
    expect(notifications.create).toHaveBeenCalledWith('cap1', expect.any(String), expect.any(String), 'ORDER', {
      orderId: 'o1',
    });
    expect(notifications.create).toHaveBeenCalledWith(
      'client1',
      'تم إغلاق رحلتك تلقائيًا',
      expect.stringContaining('WS-1'),
      'ORDER',
      { orderId: 'o1' },
    );
    expect(fcm.notifyUser).toHaveBeenCalledWith(
      'client1',
      'تم إغلاق رحلتك تلقائيًا',
      expect.stringContaining('WS-1'),
      { type: 'order_completed', orderId: 'o1' },
    );
    expect(chat.closeChatForOrder).toHaveBeenCalledWith('o1', 'COMPLETED');
  });

  it('honors ORDER_AUTO_COMPLETE_MINUTES when selecting due orders', async () => {
    const previous = process.env.ORDER_AUTO_COMPLETE_MINUTES;
    process.env.ORDER_AUTO_COMPLETE_MINUTES = '30';
    try {
      prisma.order.findMany.mockResolvedValue([]);

      await service.autoCompleteDeliveredOrders();

      const where = prisma.order.findMany.mock.calls[0][0].where;
      const cutoff = where.OR[0].deliveredAt.lt as Date;
      const expected = Date.now() - 30 * 60_000;
      expect(Math.abs(cutoff.getTime() - expected)).toBeLessThan(5_000);
    } finally {
      if (previous === undefined) delete process.env.ORDER_AUTO_COMPLETE_MINUTES;
      else process.env.ORDER_AUTO_COMPLETE_MINUTES = previous;
    }
  });

  it('parses the auto-complete window with a safe default', () => {
    expect(resolveOrderAutoCompleteMinutes('45')).toBe(45);
    expect(resolveOrderAutoCompleteMinutes('45.9')).toBe(45);
    expect(resolveOrderAutoCompleteMinutes('')).toBe(DEFAULT_ORDER_AUTO_COMPLETE_MINUTES);
    expect(resolveOrderAutoCompleteMinutes('abc')).toBe(DEFAULT_ORDER_AUTO_COMPLETE_MINUTES);
    expect(resolveOrderAutoCompleteMinutes('0')).toBe(DEFAULT_ORDER_AUTO_COMPLETE_MINUTES);
    expect(resolveOrderAutoCompleteMinutes('-5')).toBe(DEFAULT_ORDER_AUTO_COMPLETE_MINUTES);
  });

  it('records an event when an order is created', async () => {
    prisma.pricingSettings.upsert.mockResolvedValue({ basePrice: 30, pricePerKm: 8, commissionPercent: 10, minimumWalletBalance: 0 });
    tx.order.create.mockImplementation(async ({ data }: any) => ({ id: 'o9', ...data }));
    await service.create('client1', {
      pickupLabel: 'A', pickupLatitude: 30, pickupLongitude: 31,
      deliveryLabel: 'B', deliveryLatitude: 30.1, deliveryLongitude: 31.1,
      category: 'PACKAGE' as any, description: 'Box', recipientName: 'R', recipientPhone: '+201000000000',
    });

    expect(tx.orderEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'o9', fromStatus: null, toStatus: 'SEARCHING_CAPTAIN',
        actorId: 'client1', actorRole: 'CLIENT',
      }),
    });
  });

  const newOrderPayload = {
    pickupLabel: 'A', pickupLatitude: 30, pickupLongitude: 31,
    deliveryLabel: 'B', deliveryLatitude: 30.1, deliveryLongitude: 31.1,
    category: 'PACKAGE' as any, description: 'Box', recipientName: 'R', recipientPhone: '+201000000000',
  };

  const mockCreatedOrder = () => {
    tx.order.create.mockImplementation(async ({ data }: any) => ({
      id: 'o9', reference: 'WS-9', status: 'SEARCHING_CAPTAIN',
      pickupLabel: data.pickupLabel, deliveryLabel: data.deliveryLabel,
      category: data.category, price: 100, distanceKm: 5,
      pickupLatitude: data.pickupLatitude, pickupLongitude: data.pickupLongitude,
    }));
  };

  it('notifies eligible captains only after the new order is committed', async () => {
    mockCreatedOrder();
    let transactionDone = false;
    let doneAtNotify: boolean | null = null;
    prisma.$transaction.mockImplementationOnce(async (callback: any) => {
      const result = await callback(tx);
      transactionDone = true;
      return result;
    });
    fcm.notifyEligibleCaptains.mockImplementationOnce(async () => {
      doneAtNotify = transactionDone;
      return 0;
    });

    const order = await service.create('client1', newOrderPayload);

    expect(order.id).toBe('o9');
    expect(fcm.notifyEligibleCaptains).toHaveBeenCalledWith('o9');
    expect(doneAtNotify).toBe(true);
  });

  it('does not fail or change the order when FCM notification rejects', async () => {
    mockCreatedOrder();
    fcm.notifyEligibleCaptains.mockRejectedValueOnce(new Error('fcm unavailable'));

    const order = await service.create('client1', newOrderPayload);

    expect(order.status).toBe('SEARCHING_CAPTAIN');
    expect(tx.order.update).not.toHaveBeenCalled();
    expect(tx.order.updateMany).not.toHaveBeenCalled();
  });

  it('sends a cancel alert when a client cancels an assigned order', async () => {
    tx.order.findUnique.mockResolvedValue({ ...acceptedOrder });
    tx.order.update.mockResolvedValue({ ...acceptedOrder, status: 'CANCELLED' });

    await service.cancel('o1', 'client1');

    expect(fcm.cancelTripAlert).toHaveBeenCalledWith('o1');
  });

  it('rejects order creation when the client phone is missing', async () => {
    prisma.user.findUnique.mockResolvedValueOnce({ phone: null });
    await expect(service.create('client1', {
      pickupLabel: 'A', pickupLatitude: 30, pickupLongitude: 31,
      deliveryLabel: 'B', deliveryLatitude: 30.1, deliveryLongitude: 31.1,
      category: 'PACKAGE' as any, description: 'Box', recipientName: 'R', recipientPhone: '+201000000000',
    })).rejects.toMatchObject({
      status: 403,
      response: expect.objectContaining({ code: 'PROFILE_INCOMPLETE', missing: ['phone'] }),
    });
    expect(tx.order.create).not.toHaveBeenCalled();
  });

  it('rejects acceptance when the captain phone is missing', async () => {
    tx.order.findUnique.mockResolvedValue({ id: 'o1', status: 'SEARCHING_CAPTAIN', captainId: null, commission: 15, price: 150 });
    tx.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    tx.user.findUnique.mockResolvedValueOnce({ phone: '  ' });
    await expect(service.accept('o1', 'cap1')).rejects.toMatchObject({
      status: 403,
      response: expect.objectContaining({ code: 'PROFILE_INCOMPLETE' }),
    });
    expect(tx.wallet.updateMany).not.toHaveBeenCalled();
  });

  it('records an event when a captain accepts', async () => {
    tx.order.findUnique
      .mockResolvedValueOnce({ id: 'o1', status: 'SEARCHING_CAPTAIN', captainId: null, commission: 15, price: 150 })
      .mockResolvedValueOnce({ ...acceptedOrder, status: 'ACCEPTED' });
    tx.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    tx.wallet.updateMany.mockResolvedValue({ count: 1 });
    tx.order.updateMany.mockResolvedValue({ count: 1 });

    await service.accept('o1', 'cap1');

    expect(tx.orderEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'o1', fromStatus: 'SEARCHING_CAPTAIN', toStatus: 'ACCEPTED',
        actorId: 'cap1', actorRole: 'CAPTAIN',
      }),
    });
  });

  it('records an event on trip status transition', async () => {
    tx.order.findUnique.mockResolvedValue({ ...acceptedOrder });
    tx.order.update.mockImplementation(async ({ data }: any) => ({ ...acceptedOrder, ...data }));

    await service.transition('o1', 'cap1', 'ARRIVED_AT_PICKUP' as any);

    expect(tx.orderEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'o1', fromStatus: 'ACCEPTED', toStatus: 'ARRIVED_AT_PICKUP',
        actorId: 'cap1', actorRole: 'CAPTAIN',
      }),
    });
  });

  it('rejects direct PATCH jumps that require photo proof', async () => {
    tx.order.findUnique.mockResolvedValue({ ...acceptedOrder, status: 'ARRIVED_AT_PICKUP' });

    await expect(service.transition('o1', 'cap1', 'PICKED_UP' as any)).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
    expect(tx.order.update).not.toHaveBeenCalled();

    tx.order.findUnique.mockResolvedValue({ ...acceptedOrder, status: 'ON_THE_WAY' });

    await expect(service.transition('o1', 'cap1', 'DELIVERED' as any)).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
    expect(tx.order.update).not.toHaveBeenCalled();
  });

  it('allows a plain pickup confirmation for categories without an invoice', async () => {
    const packageArrived = {
      ...acceptedOrder,
      status: 'ARRIVED_AT_PICKUP',
      category: ShipmentCategory.PACKAGE,
    };
    tx.order.findUnique.mockResolvedValue(packageArrived);
    tx.order.update.mockImplementation(async ({ data }: any) => ({ ...packageArrived, ...data }));

    await service.transition('o1', 'cap1', 'PICKED_UP' as any);

    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'o1' },
      data: expect.objectContaining({ status: 'PICKED_UP' }),
    });
    expect(tx.orderEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ fromStatus: 'ARRIVED_AT_PICKUP', toStatus: 'PICKED_UP' }),
    });
  });

  it('records an event on client cancellation', async () => {
    tx.order.findUnique.mockResolvedValue({ ...acceptedOrder });
    tx.order.update.mockResolvedValue({ ...acceptedOrder, status: 'CANCELLED' });

    await service.cancel('o1', 'client1');

    expect(tx.orderEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'o1', fromStatus: 'ACCEPTED', toStatus: 'CANCELLED',
        actorId: 'client1', actorRole: 'CLIENT',
      }),
    });
  });

  it('records an event on completion and on captain release', async () => {
    tx.order.updateMany.mockResolvedValue({ count: 1 });
    tx.order.findUnique.mockResolvedValue({ ...acceptedOrder, status: 'COMPLETED' });

    await service.complete('o1', 'client1');
    expect(tx.orderEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'o1', fromStatus: 'DELIVERED', toStatus: 'COMPLETED',
        actorId: 'client1', actorRole: 'CLIENT',
      }),
    });

    jest.clearAllMocks();
    prisma.$transaction.mockImplementation(async (callback: any) => callback(tx));
    tx.order.findUnique.mockResolvedValue({ ...acceptedOrder });
    tx.order.update.mockResolvedValue({ ...acceptedOrder, captainId: null, status: 'SEARCHING_CAPTAIN' });

    await service.release('o1', 'cap1');
    expect(tx.orderEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'o1', fromStatus: 'ACCEPTED', toStatus: 'SEARCHING_CAPTAIN',
        actorId: 'cap1', actorRole: 'CAPTAIN',
      }),
    });
  });

  it('leaves no event behind when the transaction fails', async () => {
    tx.order.findUnique.mockResolvedValue({ ...acceptedOrder });
    tx.order.update.mockRejectedValue(new Error('db down'));

    await expect(service.transition('o1', 'cap1', 'ARRIVED_AT_PICKUP' as any)).rejects.toThrow('db down');
    expect(tx.orderEvent.create).not.toHaveBeenCalled();
  });

  it('shows the timeline to the owner without actor ids', async () => {
    prisma.order.findUnique.mockResolvedValue({ ...acceptedOrder, client: {}, captain: {} });
    prisma.orderEvent.findMany.mockResolvedValue([
      { id: 'e1', orderId: 'o1', fromStatus: null, toStatus: 'SEARCHING_CAPTAIN', actorId: 'client1', actorRole: 'CLIENT', note: 'Order created', createdAt: new Date() },
    ]);

    const events = await service.eventsForUser('o1', { id: 'client1', role: 'CLIENT' as any });

    expect(events).toHaveLength(1);
    expect(events[0]).not.toHaveProperty('actorId');
    expect(events[0]).toMatchObject({ toStatus: 'SEARCHING_CAPTAIN', actorRole: 'CLIENT' });
  });

  it('forbids strangers from reading the timeline', async () => {
    prisma.order.findUnique.mockResolvedValue({ ...acceptedOrder, client: {}, captain: {} });

    await expect(service.eventsForUser('o1', { id: 'stranger', role: 'CLIENT' as any })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.orderEvent.findMany).not.toHaveBeenCalled();
  });

  const publicCaptainOrder = (status = 'ACCEPTED') => ({
    id: 'o1',
    reference: 'WS-1',
    clientId: 'client1',
    captainId: 'cap1',
    status,
    client: { id: 'client1', name: 'Client', phone: '+201000000001' },
    captain: {
      id: 'cap1',
      name: 'Ahmed',
      phone: '+201000000002',
      captain: {
        rating: 4.8,
        vehicleType: 'Motorcycle',
        vehicleMake: 'Honda',
        vehicleModel: 'CG125',
        profilePhotoDocument: 'captains/cap1/photo.jpg',
      },
    },
  });

  it('returns only public captain fields to the order client after acceptance', async () => {
    prisma.order.findUnique.mockResolvedValue(publicCaptainOrder());

    const order = await service.getForUser('o1', { id: 'client1', role: UserRole.CLIENT });

    expect(order.captain).toEqual({
      id: 'cap1',
      name: 'Ahmed',
      phone: '+201000000002',
      rating: 4.8,
      vehicleType: 'Motorcycle',
      vehicleMake: 'Honda',
      vehicleModel: 'CG125',
      profilePhotoUrl: '/orders/o1/captain/photo',
    });
    expect(order.captain).not.toHaveProperty('captain');
    expect(order.captain).not.toHaveProperty('profilePhotoDocument');
  });

  it('builds an absolute photo URL from PUBLIC_API_URL when configured', async () => {
    const previous = process.env.PUBLIC_API_URL;
    process.env.PUBLIC_API_URL = 'https://api.example.test/';
    try {
      prisma.order.findUnique.mockResolvedValue(publicCaptainOrder());

      const order = await service.getForUser('o1', { id: 'client1', role: UserRole.CLIENT });

      expect(order.captain?.profilePhotoUrl).toBe(
        'https://api.example.test/api/v1/orders/o1/captain/photo',
      );
    } finally {
      if (previous === undefined) delete process.env.PUBLIC_API_URL;
      else process.env.PUBLIC_API_URL = previous;
    }
  });

  it('keeps the captain phone while the trip is active and drops it afterwards', async () => {
    for (const status of ['ACCEPTED', 'ARRIVED_AT_PICKUP', 'PICKED_UP', 'ON_THE_WAY', 'DELIVERED']) {
      prisma.order.findUnique.mockResolvedValue(publicCaptainOrder(status));
      const order = await service.getForUser('o1', { id: 'client1', role: UserRole.CLIENT });
      expect(order.captain?.phone).toBe('+201000000002');
    }

    for (const status of ['COMPLETED', 'CANCELLED']) {
      prisma.order.findUnique.mockResolvedValue(publicCaptainOrder(status));
      const order = await service.getForUser('o1', { id: 'client1', role: UserRole.CLIENT });
      expect(order.captain?.phone).toBeNull();
      // The rest of the card remains visible after the trip ends.
      expect(order.captain?.name).toBe('Ahmed');
      expect(order.captain?.vehicleType).toBe('Motorcycle');
    }
  });

  it('keeps the captain phone visible to the assigned captain after completion', async () => {
    prisma.order.findUnique.mockResolvedValue(publicCaptainOrder('COMPLETED'));

    const order = await service.getForUser('o1', { id: 'cap1', role: UserRole.CAPTAIN });

    expect(order.captain?.phone).toBe('+201000000002');
  });

  it('hides the captain card before acceptance', async () => {
    prisma.order.findUnique.mockResolvedValue({
      id: 'o1',
      reference: 'WS-1',
      clientId: 'client1',
      captainId: null,
      status: 'SEARCHING_CAPTAIN',
      client: { id: 'client1', name: 'Client', phone: '+201000000001' },
      captain: null,
    });

    const order = await service.getForUser('o1', { id: 'client1', role: UserRole.CLIENT });

    expect(order.captain).toBeNull();
  });

  it('refuses admins on shared order routes so section guards cannot be bypassed', async () => {
    prisma.order.findUnique.mockResolvedValue(publicCaptainOrder('COMPLETED'));

    await expect(
      service.getForUser('o1', { id: 'admin1', role: UserRole.ADMIN }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses admins on trip location and rating reads', async () => {
    prisma.order.findUnique.mockResolvedValue(publicCaptainOrder('ON_THE_WAY'));

    await expect(
      service.tripLocationForUser('o1', { id: 'admin1', role: UserRole.ADMIN }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.ratingForUser('o1', { id: 'admin1', role: UserRole.ADMIN }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('serves the accepted captain photo only from that captain folder', async () => {
    prisma.order.findUnique.mockResolvedValue({
      id: 'o1', clientId: 'client1', captainId: 'cap1', status: 'ACCEPTED', client: null, captain: null,
    });
    prisma.captainProfile.findUnique.mockResolvedValue({
      profilePhotoDocument: 'captains/cap1/photo.jpg',
    });
    storage.get.mockResolvedValue({
      stream: 'stream',
      contentType: 'image/jpeg',
      key: 'captains/cap1/photo.jpg',
    });

    const file = await service.captainPhotoForUser('o1', { id: 'client1', role: UserRole.CLIENT });
    expect(storage.get).toHaveBeenCalledWith('captains/cap1/photo.jpg');
    expect(file.key).toBe('captains/cap1/photo.jpg');
    expect(file.contentType).toBe('image/jpeg');

    prisma.captainProfile.findUnique.mockResolvedValue({
      profilePhotoDocument: 'captains/other/photo.jpg',
    });
    await expect(
      service.captainPhotoForUser('o1', { id: 'client1', role: UserRole.CLIENT }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('returns 404 when the captain photo object is missing from storage', async () => {
    prisma.order.findUnique.mockResolvedValue({
      id: 'o1', clientId: 'client1', captainId: 'cap1', status: 'ACCEPTED', client: null, captain: null,
    });
    prisma.captainProfile.findUnique.mockResolvedValue({
      profilePhotoDocument: 'captains/cap1/gone.jpg',
    });
    storage.get.mockResolvedValue(null);

    await expect(
      service.captainPhotoForUser('o1', { id: 'client1', role: UserRole.CLIENT }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects photo path traversal and non-image documents', async () => {
    prisma.order.findUnique.mockResolvedValue({
      id: 'o1', clientId: 'client1', captainId: 'cap1', status: 'ACCEPTED', client: null, captain: null,
    });
    storage.get.mockResolvedValue({ stream: 'stream', contentType: 'image/jpeg' });

    // Prefix passes `captains/cap1/` but resolves into another captain folder.
    prisma.captainProfile.findUnique.mockResolvedValue({
      profilePhotoDocument: 'captains/cap1/../cap2/photo.jpg',
    });
    await expect(
      service.captainPhotoForUser('o1', { id: 'client1', role: UserRole.CLIENT }),
    ).rejects.toBeInstanceOf(NotFoundException);

    // A PDF in the same folder must never be served as a photo.
    prisma.captainProfile.findUnique.mockResolvedValue({
      profilePhotoDocument: 'captains/cap1/license.pdf',
    });
    await expect(
      service.captainPhotoForUser('o1', { id: 'client1', role: UserRole.CLIENT }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.get).not.toHaveBeenCalled();
  });

  it('enforces order ownership before resolving the captain photo', async () => {
    prisma.order.findUnique.mockResolvedValue({
      id: 'o1', clientId: 'client1', captainId: 'cap1', status: 'ACCEPTED', client: null, captain: null,
    });

    await expect(
      service.captainPhotoForUser('o1', { id: 'stranger', role: UserRole.CLIENT }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.captainProfile.findUnique).not.toHaveBeenCalled();
  });

  const arrivedOrder = { ...acceptedOrder, status: 'ARRIVED_AT_PICKUP' };
  const onTheWayOrder = { ...acceptedOrder, status: 'ON_THE_WAY' };
  const pngPhoto = {
    buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
    size: 9,
  };

  it('submits pickup proof and moves to PICKED_UP', async () => {
    tx.order.findUnique.mockResolvedValue({ ...arrivedOrder });
    tx.orderProof.findFirst.mockResolvedValue(null);
    proofStorage.put.mockResolvedValue(undefined);
    tx.orderProof.create.mockImplementation(async ({ data }: any) => ({ id: 'p1', ...data }));
    tx.order.update.mockImplementation(async ({ data }: any) => ({ ...arrivedOrder, ...data }));

    await service.submitPickupProof('o1', 'cap1', pngPhoto, 'Box handed over');

    expect(proofStorage.put).toHaveBeenCalledWith(
      expect.stringMatching(/^orders\/o1\/pickup\/[0-9a-f-]{36}\.png$/),
      pngPhoto.buffer,
      'image/png',
    );
    expect(tx.orderProof.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'o1',
        type: 'PICKUP',
        photoPath: expect.stringMatching(/^orders\/o1\/pickup\/.+\.png$/),
        capturedById: 'cap1',
      }),
    });
    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'o1' },
      data: expect.objectContaining({ status: 'PICKED_UP' }),
    });
    expect(tx.orderEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ fromStatus: 'ARRIVED_AT_PICKUP', toStatus: 'PICKED_UP', actorRole: 'CAPTAIN' }),
    });
    expect(notifications.create).toHaveBeenCalledWith('client1', expect.any(String), expect.any(String), 'ORDER', {
      orderId: 'o1',
    });
  });

  it('rejects pickup proof in the wrong state, by a stranger captain, or twice', async () => {
    tx.order.findUnique.mockResolvedValue({ ...acceptedOrder, status: 'ACCEPTED' });
    tx.orderProof.findFirst.mockResolvedValue(null);

    await expect(service.submitPickupProof('o1', 'cap1')).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(tx.orderProof.create).not.toHaveBeenCalled();

    tx.order.findUnique.mockResolvedValue({ ...arrivedOrder, captainId: 'capX' });
    await expect(service.submitPickupProof('o1', 'cap1')).rejects.toBeInstanceOf(ForbiddenException);

    tx.order.findUnique.mockResolvedValue({ ...arrivedOrder });
    tx.orderProof.findFirst.mockResolvedValue({ id: 'p1' });
    await expect(service.submitPickupProof('o1', 'cap1')).rejects.toBeInstanceOf(ConflictException);
    expect(tx.order.update).not.toHaveBeenCalled();
  });

  it('submits delivery proof with a photo and moves to DELIVERED (1.0.5 clients)', async () => {
    tx.order.findUnique.mockResolvedValue({ ...onTheWayOrder });
    tx.orderProof.findFirst.mockResolvedValue(null);
    proofStorage.put.mockResolvedValue(undefined);
    tx.orderProof.create.mockImplementation(async ({ data }: any) => ({ id: 'p2', ...data }));
    tx.order.update.mockImplementation(async ({ data }: any) => ({ ...onTheWayOrder, ...data }));

    await service.submitDeliveryProof('o1', 'cap1', pngPhoto);

    expect(proofStorage.put).toHaveBeenCalledWith(
      expect.stringMatching(/^orders\/o1\/delivery\/[0-9a-f-]{36}\.png$/),
      pngPhoto.buffer,
      'image/png',
    );
    expect(tx.orderProof.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'o1',
        type: 'DELIVERY',
        photoPath: expect.stringMatching(/^orders\/o1\/delivery\/.+\.png$/),
        capturedById: 'cap1',
      }),
    });
    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'o1' },
      data: expect.objectContaining({ status: 'DELIVERED' }),
    });
    expect(tx.orderEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ fromStatus: 'ON_THE_WAY', toStatus: 'DELIVERED', actorRole: 'CAPTAIN' }),
    });
  });

  it.each([
    ShipmentCategory.PURCHASES,
    ShipmentCategory.FOOD,
    ShipmentCategory.PACKAGE,
  ])('confirms delivery without a photo for %s orders', async (category) => {
    const order = { ...onTheWayOrder, category };
    tx.order.findUnique.mockResolvedValue(order);
    tx.orderProof.findFirst.mockResolvedValue(null);
    tx.orderProof.create.mockImplementation(async ({ data }: any) => ({ id: 'p2', ...data }));
    tx.order.update.mockImplementation(async ({ data }: any) => ({ ...order, ...data }));

    const updated = await service.submitDeliveryProof('o1', 'cap1');

    expect(updated.status).toBe('DELIVERED');
    expect(proofStorage.put).not.toHaveBeenCalled();
    expect(tx.orderProof.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ orderId: 'o1', type: 'DELIVERY', photoPath: null, capturedById: 'cap1' }),
    });
    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'o1' },
      data: expect.objectContaining({ status: 'DELIVERED', deliveredAt: expect.any(Date) }),
    });
    expect(tx.orderEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ fromStatus: 'ON_THE_WAY', toStatus: 'DELIVERED', actorRole: 'CAPTAIN' }),
    });
    expect(notifications.create).toHaveBeenCalledWith('client1', expect.any(String), expect.any(String), 'ORDER', {
      orderId: 'o1',
    });
  });

  it('rejects a second delivery proof with 409', async () => {
    tx.order.findUnique.mockResolvedValue({ ...onTheWayOrder });
    tx.orderProof.findFirst.mockResolvedValue({ id: 'p2' });

    await expect(service.submitDeliveryProof('o1', 'cap1')).rejects.toBeInstanceOf(ConflictException);
    expect(tx.orderProof.create).not.toHaveBeenCalled();
    expect(tx.order.update).not.toHaveBeenCalled();
  });

  it('still requires the invoice photo for pickup in invoice categories', async () => {
    tx.order.findUnique.mockResolvedValue({ ...arrivedOrder });
    tx.orderProof.findFirst.mockResolvedValue(null);

    await expect(service.submitPickupProof('o1', 'cap1')).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.orderProof.create).not.toHaveBeenCalled();
    expect(tx.order.update).not.toHaveBeenCalled();
  });

  it('allows pickup proof without a photo for a non-invoice category', async () => {
    const packageArrived = { ...arrivedOrder, category: ShipmentCategory.PACKAGE };
    tx.order.findUnique.mockResolvedValue(packageArrived);
    tx.orderProof.findFirst.mockResolvedValue(null);
    tx.orderProof.create.mockImplementation(async ({ data }: any) => ({ id: 'p1', ...data }));
    tx.order.update.mockImplementation(async ({ data }: any) => ({ ...packageArrived, ...data }));

    const updated = await service.submitPickupProof('o1', 'cap1');

    expect(updated.status).toBe('PICKED_UP');
    expect(tx.orderProof.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ type: 'PICKUP', photoPath: null }),
    });
    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'o1' },
      data: expect.objectContaining({ status: 'PICKED_UP' }),
    });
  });

  it('still accepts a pickup photo for non-invoice categories (1.0.5 clients)', async () => {
    const packageArrived = { ...arrivedOrder, category: ShipmentCategory.PACKAGE };
    tx.order.findUnique.mockResolvedValue(packageArrived);
    tx.orderProof.findFirst.mockResolvedValue(null);
    proofStorage.put.mockResolvedValue(undefined);
    tx.orderProof.create.mockImplementation(async ({ data }: any) => ({ id: 'p1', ...data }));
    tx.order.update.mockImplementation(async ({ data }: any) => ({ ...packageArrived, ...data }));

    await service.submitPickupProof('o1', 'cap1', pngPhoto);

    expect(proofStorage.put).toHaveBeenCalled();
    expect(tx.orderProof.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: 'PICKUP',
        photoPath: expect.stringMatching(/^orders\/o1\/pickup\/.+\.png$/),
      }),
    });
  });

  it('rejects delivery proof in the wrong state or by a stranger captain', async () => {
    tx.order.findUnique.mockResolvedValue({ ...acceptedOrder, status: 'PICKED_UP' });
    tx.orderProof.findFirst.mockResolvedValue(null);

    await expect(service.submitDeliveryProof('o1', 'cap1')).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(tx.orderProof.create).not.toHaveBeenCalled();

    tx.order.findUnique.mockResolvedValue({ ...onTheWayOrder, captainId: 'capX' });
    await expect(service.submitDeliveryProof('o1', 'cap1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('changes nothing and removes the uploaded photo when DB persistence fails', async () => {
    tx.order.findUnique.mockResolvedValue({ ...arrivedOrder });
    tx.orderProof.findFirst.mockResolvedValue(null);
    proofStorage.put.mockResolvedValue(undefined);
    tx.orderProof.create.mockRejectedValue(new Error('db down'));

    await expect(service.submitPickupProof('o1', 'cap1', pngPhoto)).rejects.toThrow('db down');
    expect(tx.order.update).not.toHaveBeenCalled();
    expect(tx.orderEvent.create).not.toHaveBeenCalled();
    expect(proofStorage.delete).toHaveBeenCalledWith(
      expect.stringMatching(/^orders\/o1\/pickup\/.+\.png$/),
    );
  });

  it('aborts the whole submission when the status move fails', async () => {
    tx.order.findUnique.mockResolvedValue({ ...arrivedOrder });
    tx.orderProof.findFirst.mockResolvedValue(null);
    proofStorage.put.mockResolvedValue(undefined);
    tx.orderProof.create.mockImplementation(async ({ data }: any) => ({ id: 'p1', ...data }));
    tx.order.update.mockRejectedValue(new Error('db down'));

    await expect(service.submitPickupProof('o1', 'cap1', pngPhoto)).rejects.toThrow('db down');
    // In production the surrounding transaction rolls the proof row back too,
    // and the uploaded object is deleted as compensation.
    expect(tx.orderEvent.create).not.toHaveBeenCalled();
    expect(proofStorage.delete).toHaveBeenCalled();
  });

  it('answers 503 when proof storage is not configured and writes no rows', async () => {
    tx.order.findUnique.mockResolvedValue({ ...arrivedOrder });
    tx.orderProof.findFirst.mockResolvedValue(null);
    proofStorage.put.mockRejectedValue(new ServiceUnavailableException('proof storage unavailable'));

    await expect(service.submitPickupProof('o1', 'cap1', pngPhoto)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(tx.orderProof.create).not.toHaveBeenCalled();
    expect(tx.order.update).not.toHaveBeenCalled();
    expect(proofStorage.delete).not.toHaveBeenCalled();
  });

  it('lists proofs to the owner without internal paths, and forbids strangers', async () => {
    prisma.order.findUnique.mockResolvedValue({ ...acceptedOrder, client: {}, captain: {} });
    prisma.orderProof.findMany.mockResolvedValue([
      { id: 'p1', orderId: 'o1', type: 'PICKUP', note: null, capturedById: 'cap1', photoPath: 'proofs/o1/x.jpg', createdAt: new Date() },
      { id: 'p2', orderId: 'o1', type: 'DELIVERY', note: null, capturedById: 'cap1', photoPath: null, createdAt: new Date() },
    ]);

    const proofs = await service.proofsForUser('o1', { id: 'client1', role: 'CLIENT' as any });
    expect(proofs).toHaveLength(2);
    expect(proofs[0]).not.toHaveProperty('photoPath');
    expect(proofs[0]).toMatchObject({ type: 'PICKUP', hasPhoto: true });
    expect(proofs[1]).toMatchObject({ type: 'DELIVERY', hasPhoto: false });

    await expect(service.proofsForUser('o1', { id: 'stranger', role: 'CLIENT' as any })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('serves the pickup invoice proof to the owning client only', async () => {
    prisma.order.findUnique.mockResolvedValue({ id: 'o1', clientId: 'client1' });
    prisma.orderProof.findFirst.mockResolvedValue({
      id: 'p1',
      note: 'Invoice',
      capturedById: 'cap1',
      photoPath: 'proofs/o1/x.jpg',
      createdAt: new Date(),
    });

    const proof = await service.pickupProofForUser('o1', { id: 'client1', role: UserRole.CLIENT });
    expect(proof).toMatchObject({ id: 'p1', type: 'PICKUP', hasPhoto: true });
    expect(proof).not.toHaveProperty('photoPath');

    await expect(
      service.pickupProofForUser('o1', { id: 'stranger', role: UserRole.CLIENT }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.pickupProofForUser('o1', { id: 'cap1', role: UserRole.CAPTAIN }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('streams the pickup invoice photo to the owning client only', async () => {
    prisma.order.findUnique.mockResolvedValue({ id: 'o1', clientId: 'client1' });
    prisma.orderProof.findFirst.mockResolvedValue({ photoPath: 'orders/o1/pickup/inv.png' });
    const stream = Readable.from(['png']);
    proofStorage.get.mockResolvedValue({ stream, contentType: 'image/png', key: 'orders/o1/pickup/inv.png' });

    const file = await service.pickupProofPhotoForUser('o1', {
      id: 'client1',
      role: UserRole.CLIENT,
    });
    expect(file.contentType).toBe('image/png');
    expect(file.stream).toBe(stream);
    expect(proofStorage.get).toHaveBeenCalledWith('orders/o1/pickup/inv.png');

    await expect(
      service.pickupProofPhotoForUser('o1', { id: 'stranger', role: UserRole.CLIENT }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.pickupProofPhotoForUser('o1', { id: 'cap1', role: UserRole.CAPTAIN }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    prisma.orderProof.findFirst.mockResolvedValue(null);
    await expect(
      service.pickupProofPhotoForUser('o1', { id: 'client1', role: UserRole.CLIENT }),
    ).rejects.toMatchObject({ response: { message: PROOF_FILE_UNAVAILABLE_MESSAGE } });
  });

  it('streams proof photos to authorized parties only', async () => {
    prisma.order.findUnique.mockResolvedValue({ ...acceptedOrder, client: {}, captain: {} });
    prisma.orderProof.findUnique.mockResolvedValue({
      id: 'p1', orderId: 'o1', type: 'PICKUP', photoPath: 'orders/o1/pickup/x.jpg',
    });
    const stream = Readable.from(['jpeg']);
    proofStorage.get.mockResolvedValue({ stream, contentType: 'image/jpeg', key: 'orders/o1/pickup/x.jpg' });

    const file = await service.proofPhotoForUser('o1', 'p1', { id: 'cap1', role: 'CAPTAIN' as any });
    expect(file.stream).toBe(stream);
    expect(file.contentType).toBe('image/jpeg');
    expect(proofStorage.get).toHaveBeenCalledWith('orders/o1/pickup/x.jpg');

    await expect(
      service.proofPhotoForUser('o1', 'p1', { id: 'stranger', role: 'CLIENT' as any }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    prisma.orderProof.findUnique.mockResolvedValue({ id: 'p1', orderId: 'other', type: 'PICKUP', photoPath: 'orders/other/pickup/x.jpg' });
    await expect(
      service.proofPhotoForUser('o1', 'p1', { id: 'client1', role: 'CLIENT' as any }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('serves proof photos stored with Windows separators', async () => {
    prisma.order.findUnique.mockResolvedValue({ ...acceptedOrder, client: {}, captain: {} });
    prisma.orderProof.findUnique.mockResolvedValue({
      id: 'p1', orderId: 'o1', type: 'PICKUP', photoPath: 'orders\\o1\\pickup\\x.jpg',
    });
    const stream = Readable.from(['jpeg']);
    proofStorage.get.mockResolvedValue({ stream, contentType: 'image/jpeg', key: 'orders/o1/pickup/x.jpg' });

    const file = await service.proofPhotoForUser('o1', 'p1', { id: 'cap1', role: 'CAPTAIN' as any });
    expect(file.contentType).toBe('image/jpeg');
    expect(proofStorage.get).toHaveBeenCalledWith('orders/o1/pickup/x.jpg');
  });

  it('serves invoice photos stored with Windows separators', async () => {
    prisma.order.findUnique.mockResolvedValue({ ...invoiceOrder, client: {}, captain: {} });
    prisma.purchaseInvoice.findUnique.mockResolvedValue({ photoPath: 'orders\\o1\\invoice\\inv.png' });
    const stream = Readable.from(['png']);
    proofStorage.get.mockResolvedValue({ stream, contentType: 'image/png', key: 'orders/o1/invoice/inv.png' });

    const file = await service.invoicePhotoForUser('o1', { id: 'client1', role: 'CLIENT' as any });
    expect(file.contentType).toBe('image/png');
    expect(proofStorage.get).toHaveBeenCalledWith('orders/o1/invoice/inv.png');
  });

  it('returns 404 for legacy local-disk proof rows and missing bucket objects', async () => {
    prisma.order.findUnique.mockResolvedValue({ ...acceptedOrder, client: {}, captain: {} });
    prisma.orderProof.findUnique.mockResolvedValue({
      id: 'p1', orderId: 'o1', type: 'PICKUP', photoPath: 'proofs/o1/legacy.jpg',
    });

    await expect(
      service.proofPhotoForUser('o1', 'p1', { id: 'cap1', role: 'CAPTAIN' as any }),
    ).rejects.toMatchObject({ response: { message: PROOF_FILE_UNAVAILABLE_MESSAGE } });
    expect(proofStorage.get).not.toHaveBeenCalled();

    prisma.orderProof.findUnique.mockResolvedValue({
      id: 'p1', orderId: 'o1', type: 'PICKUP', photoPath: 'orders/o1/pickup/gone.jpg',
    });
    proofStorage.get.mockResolvedValue(null);
    await expect(
      service.proofPhotoForUser('o1', 'p1', { id: 'cap1', role: 'CAPTAIN' as any }),
    ).rejects.toMatchObject({ response: { message: PROOF_FILE_UNAVAILABLE_MESSAGE } });
  });

  const invoiceOrder = {
    id: 'o1', clientId: 'client1', captainId: 'cap1', status: 'PICKED_UP',
    category: ShipmentCategory.PURCHASES, estimatedBudget: 250,
  };

  it('rejects invoice upload by an unassigned captain or for an unsupported category', async () => {
    tx.order.findUnique.mockResolvedValue({ ...invoiceOrder, captainId: 'capX' });
    await expect(service.submitInvoice('o1', 'cap1', { amount: 100 }, pngPhoto)).rejects.toBeInstanceOf(ForbiddenException);

    tx.order.findUnique.mockResolvedValue({ ...invoiceOrder, category: ShipmentCategory.PACKAGE });
    await expect(service.submitInvoice('o1', 'cap1', { amount: 100 }, pngPhoto)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(tx.purchaseInvoice.create).not.toHaveBeenCalled();
  });

  it('rejects invalid amounts, budgets, duplicate invoices, and bad image bytes', async () => {
    tx.order.findUnique.mockResolvedValue({ ...invoiceOrder });
    await expect(service.submitInvoice('o1', 'cap1', { amount: -1 }, pngPhoto)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.submitInvoice('o1', 'cap1', { amount: 0 }, pngPhoto)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.submitInvoice('o1', 'cap1', { amount: 251 }, pngPhoto)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'BUDGET_EXCEEDED' }),
    });
    expect(tx.purchaseInvoice.create).not.toHaveBeenCalled();

    tx.purchaseInvoice.findUnique.mockResolvedValue({ id: 'existing' });
    await expect(service.submitInvoice('o1', 'cap1', { amount: 100 }, pngPhoto)).rejects.toBeInstanceOf(ConflictException);

    tx.purchaseInvoice.findUnique.mockResolvedValue(null);
    jest.restoreAllMocks();
    await expect(service.submitInvoice('o1', 'cap1', { amount: 100 }, { buffer: Buffer.from('not-image'), size: 9 }))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(service.submitInvoice('o1', 'cap1', { amount: 100 }, { buffer: pngPhoto.buffer, size: 5 * 1024 * 1024 + 1 }))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(tx.purchaseInvoice.create).not.toHaveBeenCalled();
  });

  it('submits an invoice with a private photo key and records an event', async () => {
    tx.order.findUnique.mockResolvedValue({ ...invoiceOrder });
    tx.purchaseInvoice.findUnique.mockResolvedValue(null);
    tx.purchaseInvoice.create.mockImplementation(async ({ data }: any) => ({
      id: 'invoice1', ...data, status: PurchaseInvoiceStatus.SUBMITTED, createdAt: new Date(),
    }));
    prisma.order.findUnique.mockResolvedValue({ clientId: 'client1' });
    proofStorage.put.mockResolvedValue(undefined);

    const result = await service.submitInvoice('o1', 'cap1', { amount: 120, note: 'Receipt' }, pngPhoto);

    expect(proofStorage.put).toHaveBeenCalledWith(
      expect.stringMatching(/^orders\/o1\/invoice\/[0-9a-f-]{36}\.png$/),
      pngPhoto.buffer,
      'image/png',
    );
    expect(result).not.toHaveProperty('photoPath');
    expect(result).toMatchObject({ id: 'invoice1', amount: expect.anything(), hasPhoto: true });
    expect(tx.orderEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ orderId: 'o1', fromStatus: 'PICKED_UP', toStatus: 'PICKED_UP', actorRole: 'CAPTAIN' }),
    });
    expect(notifications.create).toHaveBeenCalledWith('client1', expect.any(String), expect.any(String), 'ORDER', { orderId: 'o1' });
  });

  it('removes the uploaded invoice photo when the row cannot be written', async () => {
    tx.order.findUnique.mockResolvedValue({ ...invoiceOrder });
    tx.purchaseInvoice.findUnique.mockResolvedValue(null);
    tx.purchaseInvoice.create.mockRejectedValue(new Error('db down'));
    proofStorage.put.mockResolvedValue(undefined);

    await expect(
      service.submitInvoice('o1', 'cap1', { amount: 120 }, pngPhoto),
    ).rejects.toThrow('db down');
    expect(proofStorage.delete).toHaveBeenCalledWith(
      expect.stringMatching(/^orders\/o1\/invoice\/.+\.png$/),
    );
    expect(tx.orderEvent.create).not.toHaveBeenCalled();
  });

  it('lets only the owner respond once and does not move money', async () => {
    const submitted = { id: 'invoice1', orderId: 'o1', status: PurchaseInvoiceStatus.SUBMITTED, clientRespondedAt: null, photoPath: 'proofs/o1/random.png' };
    tx.order.findUnique.mockResolvedValue({ ...invoiceOrder });
    tx.purchaseInvoice.findUnique.mockResolvedValueOnce(submitted).mockResolvedValueOnce({
      ...submitted, status: PurchaseInvoiceStatus.DISPUTED, clientRespondedAt: new Date(), clientResponseReason: 'Mismatch',
    });
    tx.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
    prisma.order.findUnique.mockResolvedValue({ captainId: 'cap1' });

    const result = await service.respondToInvoice('o1', 'client1', { action: 'DISPUTED', reason: 'Mismatch' });

    expect(result).toMatchObject({ status: PurchaseInvoiceStatus.DISPUTED, hasPhoto: true });
    expect(tx.orderEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ actorId: 'client1', actorRole: 'CLIENT', fromStatus: 'PICKED_UP', toStatus: 'PICKED_UP' }),
    });
    expect(tx.wallet.update).not.toHaveBeenCalled();
    expect(tx.walletTransaction.create).not.toHaveBeenCalled();

    tx.order.findUnique.mockResolvedValue({ ...invoiceOrder, clientId: 'another-client' });
    await expect(service.respondToInvoice('o1', 'client1', { action: 'CONFIRMED' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows a single confirmation without a reason', async () => {
    const submitted = { id: 'invoice1', orderId: 'o1', status: PurchaseInvoiceStatus.SUBMITTED, clientRespondedAt: null, photoPath: 'proofs/o1/random.png' };
    tx.order.findUnique.mockResolvedValue({ ...invoiceOrder });
    tx.purchaseInvoice.findUnique.mockResolvedValueOnce(submitted).mockResolvedValueOnce({
      ...submitted, status: PurchaseInvoiceStatus.CONFIRMED, clientRespondedAt: new Date(),
    });
    tx.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
    prisma.order.findUnique.mockResolvedValue({ captainId: 'cap1' });

    const result = await service.respondToInvoice('o1', 'client1', { action: 'CONFIRMED' });

    expect(result.status).toBe(PurchaseInvoiceStatus.CONFIRMED);
    tx.purchaseInvoice.findUnique.mockResolvedValue({ ...submitted, status: PurchaseInvoiceStatus.CONFIRMED });
    await expect(service.respondToInvoice('o1', 'client1', { action: 'CONFIRMED' })).rejects.toBeInstanceOf(ConflictException);
    expect(tx.purchaseInvoice.updateMany).toHaveBeenCalledTimes(1);
  });

  it('hides invoices and photos from unrelated users', async () => {
    prisma.order.findUnique.mockResolvedValue({ ...invoiceOrder, client: {}, captain: {} });
    await expect(service.invoiceForUser('o1', { id: 'stranger', role: 'CLIENT' as any })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.purchaseInvoice.findUnique).not.toHaveBeenCalled();
  });

  describe('processDueCommissionRefunds', () => {
    beforeEach(() => {
      prisma.commissionRefundCase.updateMany.mockResolvedValue({ count: 0 });
      prisma.commissionRefundCase.findMany.mockResolvedValue([]);
      prisma.commissionRefundCase.findUnique.mockReset();
      prisma.commissionRefundCase.update.mockReset();
      tx.commissionRefundCase.findUnique.mockReset();
      tx.commissionRefundCase.update.mockReset();
      tx.order.findUnique.mockReset();
      tx.wallet.update.mockReset();
      tx.walletTransaction.create.mockReset();
      tx.walletTransaction.findFirst.mockReset();
    });

    it('processes a due case: credits wallet, creates tx, marks REFUNDED, notifies', async () => {
      const dueCase = {
        id: 'crc1', orderId: 'o1', captainId: 'cap1', amount: 15, currency: 'EGP', status: 'PENDING', source: 'CLIENT_CANCEL',
        order: { id: 'o1', status: 'CANCELLED', captainId: 'cap1', commission: 15, reference: 'WS-1' },
      };
      prisma.commissionRefundCase.findMany.mockResolvedValue([{ id: 'crc1' }]);
      prisma.commissionRefundCase.updateMany
        .mockResolvedValueOnce({ count: 0 }) // unstuck
        .mockResolvedValueOnce({ count: 1 }); // claim
      prisma.commissionRefundCase.findUnique.mockResolvedValue(dueCase);
      tx.commissionRefundCase.findUnique.mockResolvedValue({ walletTransactionId: null });
      tx.order.findUnique.mockResolvedValue({ status: 'CANCELLED', captainId: 'cap1' });
      tx.wallet.update.mockResolvedValue({});
      tx.walletTransaction.create.mockResolvedValue({ id: 'wt1' });
      tx.commissionRefundCase.update.mockResolvedValue({});

      const result = await service.processDueCommissionRefunds();

      expect(result).toEqual({ claimed: 1, processed: 1, skipped: 0 });
      expect(tx.wallet.update).toHaveBeenCalledWith({
        where: { userId: 'cap1' },
        data: { balance: { increment: expect.anything() } },
      });
      expect(tx.walletTransaction.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ userId: 'cap1', orderId: 'o1', type: 'COMMISSION_REFUND' }),
      });
      expect(tx.commissionRefundCase.update).toHaveBeenCalledWith({
        where: { id: 'crc1' },
        data: expect.objectContaining({ status: 'REFUNDED', walletTransactionId: 'wt1', processedAt: expect.any(Date) }),
      });
      expect(notifications.create).toHaveBeenCalledWith('cap1', expect.any(String), expect.any(String), 'PAYMENT', expect.objectContaining({ commissionRefundCaseId: 'crc1' }));
    });

    it('does not double-refund when walletTransactionId already exists', async () => {
      const dueCase = {
        id: 'crc1', orderId: 'o1', captainId: 'cap1', amount: 15, currency: 'EGP', source: 'CLIENT_CANCEL',
        order: { id: 'o1', status: 'CANCELLED', captainId: 'cap1', commission: 15, reference: 'WS-1' },
      };
      prisma.commissionRefundCase.findMany.mockResolvedValue([{ id: 'crc1' }]);
      prisma.commissionRefundCase.updateMany
        .mockResolvedValueOnce({ count: 0 })
        .mockResolvedValueOnce({ count: 1 });
      prisma.commissionRefundCase.findUnique.mockResolvedValue(dueCase);
      tx.commissionRefundCase.findUnique.mockResolvedValue({ walletTransactionId: 'wt-existing' });
      tx.commissionRefundCase.update.mockResolvedValue({});

      const result = await service.processDueCommissionRefunds();

      expect(result.processed).toBe(1);
      expect(tx.wallet.update).not.toHaveBeenCalled();
      expect(tx.walletTransaction.create).not.toHaveBeenCalled();
      expect(tx.commissionRefundCase.update).toHaveBeenCalledWith({
        where: { id: 'crc1' },
        data: expect.objectContaining({ status: 'REFUNDED' }),
      });
    });

    it('cancels case when order is no longer CANCELLED at execution time', async () => {
      const dueCase = {
        id: 'crc1', orderId: 'o1', captainId: 'cap1', amount: 15, currency: 'EGP', source: 'CLIENT_CANCEL',
        order: { id: 'o1', status: 'DELIVERED', captainId: 'cap1', commission: 15, reference: 'WS-1' },
      };
      prisma.commissionRefundCase.findMany.mockResolvedValue([{ id: 'crc1' }]);
      prisma.commissionRefundCase.updateMany
        .mockResolvedValueOnce({ count: 0 })
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 1 }); // cancel
      prisma.commissionRefundCase.findUnique.mockResolvedValue(dueCase);

      const result = await service.processDueCommissionRefunds();

      expect(result).toEqual({ claimed: 1, processed: 0, skipped: 1 });
      expect(prisma.commissionRefundCase.updateMany).toHaveBeenCalledWith({
        where: { id: 'crc1', status: 'PROCESSING' },
        data: { status: 'CANCELLED' },
      });
      expect(tx.wallet.update).not.toHaveBeenCalled();
    });

    it('processes CAPTAIN_RELEASE when order is no longer assigned to same captain', async () => {
      const dueCase = {
        id: 'crc-r1', orderId: 'o1', captainId: 'cap1', amount: 15, currency: 'EGP', source: 'CAPTAIN_RELEASE',
        order: { id: 'o1', status: 'SEARCHING_CAPTAIN', captainId: null, commission: 15, reference: 'WS-1' },
      };
      prisma.commissionRefundCase.findMany.mockResolvedValue([{ id: 'crc-r1' }]);
      prisma.commissionRefundCase.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
      prisma.commissionRefundCase.findUnique.mockResolvedValue(dueCase);
      tx.commissionRefundCase.findUnique.mockResolvedValue({ walletTransactionId: null });
      tx.order.findUnique.mockResolvedValue({ status: 'SEARCHING_CAPTAIN', captainId: null });
      tx.wallet.update.mockResolvedValue({});
      tx.walletTransaction.create.mockResolvedValue({ id: 'wt-r1' });
      tx.commissionRefundCase.update.mockResolvedValue({});

      const result = await service.processDueCommissionRefunds();

      expect(result).toEqual({ claimed: 1, processed: 1, skipped: 0 });
      expect(tx.wallet.update).toHaveBeenCalledWith({ where: { userId: 'cap1' }, data: { balance: { increment: expect.anything() } } });
      expect(tx.commissionRefundCase.update).toHaveBeenCalledWith({ where: { id: 'crc-r1' }, data: expect.objectContaining({ status: 'REFUNDED', walletTransactionId: 'wt-r1' }) });
    });

    it('does not refund CAPTAIN_RELEASE if same captain accepted the order again', async () => {
      const dueCase = {
        id: 'crc-r2', orderId: 'o1', captainId: 'cap1', amount: 15, currency: 'EGP', source: 'CAPTAIN_RELEASE',
        order: { id: 'o1', status: 'ACCEPTED', captainId: 'cap1', commission: 15, reference: 'WS-1' },
      };
      prisma.commissionRefundCase.findMany.mockResolvedValue([{ id: 'crc-r2' }]);
      prisma.commissionRefundCase.updateMany
        .mockResolvedValueOnce({ count: 0 })
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 1 });
      prisma.commissionRefundCase.findUnique.mockResolvedValue(dueCase);

      const result = await service.processDueCommissionRefunds();

      expect(result).toEqual({ claimed: 1, processed: 0, skipped: 1 });
      expect(prisma.commissionRefundCase.updateMany).toHaveBeenCalledWith({
        where: { id: 'crc-r2', status: 'PROCESSING' },
        data: { status: 'CANCELLED' },
      });
      expect(tx.wallet.update).not.toHaveBeenCalled();
    });

    it('recovers stuck PROCESSING cases older than 10 minutes', async () => {
      prisma.commissionRefundCase.updateMany.mockResolvedValue({ count: 1 });
      prisma.commissionRefundCase.findMany.mockResolvedValue([]);

      await service.processDueCommissionRefunds();

      expect(prisma.commissionRefundCase.updateMany).toHaveBeenCalledWith({
        where: { status: 'PROCESSING', updatedAt: { lt: expect.any(Date) } },
        data: { status: 'PENDING' },
      });
    });
  });

  describe('listForUser', () => {
    const captain = { id: 'cap1', role: UserRole.CAPTAIN };
    const rows = [
      { id: 'o2', createdAt: new Date('2026-02-02T00:00:00.000Z') },
      { id: 'o1', createdAt: new Date('2026-02-01T00:00:00.000Z') },
    ];

    it('returns a plain array capped at 100 when no pagination is requested', async () => {
      prisma.order.findMany.mockResolvedValue(rows);

      await expect(service.listForUser(captain)).resolves.toEqual(rows);
      expect(prisma.order.findMany).toHaveBeenCalledWith({
        where: { captainId: 'cap1' },
        select: expect.objectContaining({ id: true, reference: true }),
        orderBy: { createdAt: 'desc' },
        take: 100,
      });
      expect(prisma.order.findFirst).not.toHaveBeenCalled();
    });

    it('returns an envelope and a cursor when a limit is supplied', async () => {
      prisma.order.findMany.mockResolvedValue([
        ...rows,
        { id: 'o0', createdAt: new Date('2026-01-31T00:00:00.000Z') },
      ]);

      await expect(service.listForUser(captain, { limit: 2 })).resolves.toEqual({
        items: rows,
        nextCursor: 'o1',
      });
      expect(prisma.order.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 3,
        }),
      );
    });

    it('returns a null nextCursor on the last page', async () => {
      prisma.order.findMany.mockResolvedValue([rows[0]]);

      await expect(service.listForUser(captain, { limit: 20 })).resolves.toEqual({
        items: [rows[0]],
        nextCursor: null,
      });
    });

    it('anchors the next page on the cursor row within the same user scope', async () => {
      const anchor = new Date('2026-02-01T00:00:00.000Z');
      prisma.order.findFirst.mockResolvedValue({ createdAt: anchor });
      prisma.order.findMany.mockResolvedValue([
        { id: 'o0', createdAt: new Date('2026-01-31T00:00:00.000Z') },
      ]);

      const result = await service.listForUser(captain, {
        cursor: 'o1',
        limit: 1,
      });

      expect(prisma.order.findFirst).toHaveBeenCalledWith({
        where: { captainId: 'cap1', id: 'o1' },
        select: { createdAt: true },
      });
      expect(prisma.order.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            captainId: 'cap1',
            AND: [
              {
                OR: [
                  { createdAt: { lt: anchor } },
                  { createdAt: anchor, id: { lt: 'o1' } },
                ],
              },
            ],
          },
        }),
      );
      expect(result).toEqual({
        items: [{ id: 'o0', createdAt: new Date('2026-01-31T00:00:00.000Z') }],
        nextCursor: null,
      });
    });

    it('refuses a cursor that belongs to another user', async () => {
      prisma.order.findFirst.mockResolvedValue(null);

      await expect(
        service.listForUser(captain, { cursor: 'other-order', limit: 20 }),
      ).resolves.toEqual({ items: [], nextCursor: null });
      expect(prisma.order.findFirst).toHaveBeenCalledWith({
        where: { captainId: 'cap1', id: 'other-order' },
        select: { createdAt: true },
      });
      expect(prisma.order.findMany).not.toHaveBeenCalled();
    });

    it('applies the status filter and scopes clients to their own orders', async () => {
      prisma.order.findMany.mockResolvedValue([]);

      await service.listForUser(
        { id: 'client1', role: UserRole.CLIENT },
        { status: OrderStatus.COMPLETED, limit: 20 },
      );

      expect(prisma.order.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { clientId: 'client1', status: OrderStatus.COMPLETED },
        }),
      );
    });

    it('selects only public profile fields for the embedded client and captain', async () => {
      prisma.order.findMany.mockResolvedValue([]);

      await service.listForUser(captain);

      const select = prisma.order.findMany.mock.calls[0][0].select;
      expect(select.client).toEqual({
        select: { id: true, name: true, phone: true },
      });
      expect(select.captain).toEqual({
        select: { id: true, name: true, phone: true },
      });
      expect(select.client.select.email).toBeUndefined();
      expect(select.client.select.wallet).toBeUndefined();
    });
  });

  describe('welcome offer promo commission', () => {
    const future = () => new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
    const past = () => new Date(Date.now() - 24 * 60 * 60 * 1000);

    it('shows the promo commission in the available feed for an eligible captain', async () => {
      prisma.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE', isOnline: true, serviceRadiusKm: 10 });
      prisma.captainProfile.update.mockResolvedValue({});
      prisma.order.findMany.mockResolvedValue([
        { id: 'near', pickupLatitude: 30.05, pickupLongitude: 31.24, price: 200, commission: 20 },
      ]);
      prisma.welcomeBonusGrant.findUnique.mockResolvedValue({
        id: 'g1',
        promoEndsAt: future(),
        promoCommissionPercent: 5,
      });

      const result = await service.available('cap1', 30.0444, 31.2357);

      expect(result[0].commission).toBe(10);
    });

    it('keeps the normal commission in the feed once the promo window ends', async () => {
      prisma.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE', isOnline: true, serviceRadiusKm: 10 });
      prisma.captainProfile.update.mockResolvedValue({});
      prisma.order.findMany.mockResolvedValue([
        { id: 'near', pickupLatitude: 30.05, pickupLongitude: 31.24, price: 200, commission: 20 },
      ]);
      prisma.welcomeBonusGrant.findUnique.mockResolvedValue({
        id: 'g1',
        promoEndsAt: past(),
        promoCommissionPercent: 5,
      });

      const result = await service.available('cap1', 30.0444, 31.2357);

      expect(result[0].commission).toBe(20);
    });

    it('reserves the promo commission and records the applied percent at acceptance', async () => {
      tx.order.findUnique.mockResolvedValue({
        id: 'o1',
        status: 'SEARCHING_CAPTAIN',
        captainId: null,
        commission: 20,
        price: 200,
      });
      tx.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE' });
      tx.wallet.updateMany.mockResolvedValue({ count: 1 });
      tx.order.updateMany.mockResolvedValue({ count: 1 });
      tx.welcomeBonusGrant.findUnique.mockResolvedValue({
        id: 'g1',
        promoEndsAt: future(),
        promoCommissionPercent: 5,
      });

      await service.accept('o1', 'cap1');

      const update = tx.order.updateMany.mock.calls[0][0].data;
      expect(update.commission.toString()).toBe('10');
      expect(update.commissionPercentApplied.toString()).toBe('5');
      expect(update.welcomeOfferGrantId).toBe('g1');
      expect(tx.wallet.updateMany.mock.calls[0][0].data.balance.decrement.toString()).toBe('10');
      expect(
        tx.walletTransaction.create.mock.calls[0][0].data.amount.toString(),
      ).toBe('-10');
    });

    it('uses the normal commission when the promo window has ended', async () => {
      tx.order.findUnique.mockResolvedValue({
        id: 'o1',
        status: 'SEARCHING_CAPTAIN',
        captainId: null,
        commission: 20,
        price: 200,
      });
      tx.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE' });
      tx.wallet.updateMany.mockResolvedValue({ count: 1 });
      tx.order.updateMany.mockResolvedValue({ count: 1 });
      tx.welcomeBonusGrant.findUnique.mockResolvedValue({
        id: 'g1',
        promoEndsAt: past(),
        promoCommissionPercent: 5,
      });

      await service.accept('o1', 'cap1');

      const update = tx.order.updateMany.mock.calls[0][0].data;
      expect(update.commission.toString()).toBe('20');
      expect(update.commissionPercentApplied.toString()).toBe('10');
      expect(update.welcomeOfferGrantId).toBeNull();
    });

    it('uses the normal commission when the captain has no grant', async () => {
      tx.order.findUnique.mockResolvedValue({
        id: 'o1',
        status: 'SEARCHING_CAPTAIN',
        captainId: null,
        commission: 20,
        price: 200,
      });
      tx.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE' });
      tx.wallet.updateMany.mockResolvedValue({ count: 1 });
      tx.order.updateMany.mockResolvedValue({ count: 1 });
      tx.welcomeBonusGrant.findUnique.mockResolvedValue(null);

      await service.accept('o1', 'cap1');

      const update = tx.order.updateMany.mock.calls[0][0].data;
      expect(update.commission.toString()).toBe('20');
      expect(update.commissionPercentApplied.toString()).toBe('10');
      expect(update.welcomeOfferGrantId).toBeNull();
    });

    it('refunds the promo amount stored on the order on captain release', async () => {
      tx.order.findUnique.mockResolvedValue({
        ...acceptedOrder,
        commission: 10,
        price: 200,
      });
      tx.pricingSettings.upsert.mockResolvedValue({
        captainReleaseRefundDelayed: false,
        commissionRefundDelayHours: 24,
      });
      tx.order.update.mockResolvedValue({ ...acceptedOrder, captainId: null, status: 'SEARCHING_CAPTAIN' });

      await service.release('o1', 'cap1');

      const walletUpdate = tx.wallet.update.mock.calls[0][0];
      expect(walletUpdate.data.balance.increment.toString()).toBe('10');
      const refund = tx.walletTransaction.create.mock.calls[0][0].data;
      expect(refund.type).toBe('COMMISSION_REFUND');
      expect(refund.amount.toString()).toBe('10');
    });

    it('stores the promo amount in a delayed refund case when no commission row exists', async () => {
      tx.order.findUnique.mockResolvedValue({
        ...acceptedOrder,
        commission: 10,
        price: 200,
      });
      tx.pricingSettings.upsert.mockResolvedValue({
        captainReleaseRefundDelayed: true,
        commissionRefundDelayHours: 12,
      });
      tx.order.update.mockResolvedValue({ ...acceptedOrder, captainId: null, status: 'SEARCHING_CAPTAIN' });
      tx.commissionRefundCase.findUnique.mockResolvedValue(null);
      tx.walletTransaction.findFirst.mockResolvedValue(null);
      tx.commissionRefundCase.create.mockResolvedValue({ id: 'crc1' });

      await service.release('o1', 'cap1');

      const created = tx.commissionRefundCase.create.mock.calls[0][0].data;
      expect(created.amount.toString()).toBe('10');
    });
  });
});
