import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AdminNotificationsService } from '../admin-notifications/admin-notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { AdvanceRequestsService } from './advance-requests.service';

describe('AdvanceRequestsService', () => {
  const prisma = {
    user: { findUnique: jest.fn() },
    captainProfile: { findUnique: jest.fn() },
    pricingSettings: { upsert: jest.fn() },
    captainAdvance: { aggregate: jest.fn(), findMany: jest.fn() },
    order: { count: jest.fn() },
    topUp: { count: jest.fn() },
    advanceRequest: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
    },
  };
  const adminNotifications = { create: jest.fn().mockResolvedValue(undefined) };
  const service = new AdvanceRequestsService(
    prisma as unknown as PrismaService,
    adminNotifications as unknown as AdminNotificationsService,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.user.findUnique.mockResolvedValue({ id: 'cap1', name: 'Captain One', role: 'CAPTAIN', suspendedAt: null });
    prisma.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    // The PricingSettings defaults: 200 per operation, 400 open total and no
    // eligibility constraint (0 trips / top-up not required).
    prisma.pricingSettings.upsert.mockResolvedValue({
      manualCreditMaxAmount: 200,
      advanceMaxOpenTotal: 400,
      currency: 'EGP',
      advanceMinCompletedTrips: 0,
      advanceRequiresTopUp: false,
    });
    prisma.order.count.mockResolvedValue(0);
    prisma.topUp.count.mockResolvedValue(0);
    prisma.captainAdvance.aggregate.mockResolvedValue({ _sum: { remainingAmount: null } });
    prisma.advanceRequest.findFirst.mockResolvedValue(null);
    prisma.advanceRequest.create.mockImplementation(async ({ data }: any) => ({ id: 'req1', status: 'PENDING', ...data }));
    prisma.advanceRequest.updateMany.mockResolvedValue({ count: 1 });
    prisma.advanceRequest.findUnique.mockResolvedValue({ id: 'req1', captainId: 'cap1', status: 'PENDING' });
    prisma.advanceRequest.findMany.mockResolvedValue([]);
  });

  it('creates a pending request and notifies the admin feed', async () => {
    const request = await service.create('cap1', { amount: 150, reason: 'Fuel money' });

    expect(prisma.advanceRequest.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ captainId: 'cap1', reason: 'Fuel money', currency: 'EGP' }),
    });
    expect(adminNotifications.create).toHaveBeenCalledWith(
      'ADVANCE_REQUESTED',
      expect.any(String),
      expect.stringContaining('150.00'),
      expect.objectContaining({ requestId: 'req1', captainId: 'cap1' }),
    );
    expect(request).toMatchObject({ id: 'req1', status: 'PENDING' });
  });

  it('requires a non-empty reason', async () => {
    await expect(service.create('cap1', { amount: 100, reason: '   ' })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.advanceRequest.create).not.toHaveBeenCalled();
  });

  it('rejects an amount above manualCreditMaxAmount', async () => {
    await expect(service.create('cap1', { amount: 200.01, reason: 'Fuel money' }))
      .rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(prisma.advanceRequest.create).not.toHaveBeenCalled();
  });

  it('rejects an amount that would push open debt over advanceMaxOpenTotal', async () => {
    prisma.captainAdvance.aggregate.mockResolvedValue({ _sum: { remainingAmount: 300 } });

    // 300 open + 150 requested = 450 > the configured 400 open total.
    await expect(service.create('cap1', { amount: 150, reason: 'Fuel money' }))
      .rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(prisma.advanceRequest.create).not.toHaveBeenCalled();
  });

  it('caps a runaway manualCreditMaxAmount at the absolute safety ceiling', async () => {
    prisma.pricingSettings.upsert.mockResolvedValue({ manualCreditMaxAmount: 9000, advanceMaxOpenTotal: 9000, currency: 'EGP' });

    await expect(service.create('cap1', { amount: 5000.01, reason: 'Fuel money' }))
      .rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(prisma.advanceRequest.create).not.toHaveBeenCalled();
  });

  it('rejects a second request while one is still pending', async () => {
    prisma.advanceRequest.findFirst.mockResolvedValue({ id: 'req0', status: 'PENDING' });

    await expect(service.create('cap1', { amount: 100, reason: 'Fuel money' })).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.advanceRequest.create).not.toHaveBeenCalled();
  });

  it('maps the partial-unique-index race (P2002) to a conflict', async () => {
    prisma.advanceRequest.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('duplicate', { code: 'P2002', clientVersion: '6.19.3' }),
    );

    await expect(service.create('cap1', { amount: 100, reason: 'Fuel money' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects a suspended captain', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'cap1', name: 'Captain One', role: 'CAPTAIN', suspendedAt: new Date() });

    await expect(service.create('cap1', { amount: 100, reason: 'Fuel money' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.advanceRequest.create).not.toHaveBeenCalled();
  });

  it('rejects a captain that is not ACTIVE yet', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({ status: 'PENDING' });

    await expect(service.create('cap1', { amount: 100, reason: 'Fuel money' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.advanceRequest.create).not.toHaveBeenCalled();
  });

  it('rejects a request when the captain has not completed enough trips', async () => {
    prisma.pricingSettings.upsert.mockResolvedValue({
      manualCreditMaxAmount: 200, advanceMaxOpenTotal: 400, currency: 'EGP',
      advanceMinCompletedTrips: 10, advanceRequiresTopUp: false,
    });
    prisma.order.count.mockResolvedValue(7);

    await expect(service.create('cap1', { amount: 100, reason: 'Fuel money' }))
      .rejects.toThrow('تحتاج إلى إكمال 3 رحلة');
    expect(prisma.order.count).toHaveBeenCalledWith({
      where: { captainId: 'cap1', status: { in: ['DELIVERED', 'COMPLETED'] } },
    });
    expect(prisma.advanceRequest.create).not.toHaveBeenCalled();
  });

  it('accepts a request at exactly the configured trip threshold', async () => {
    prisma.pricingSettings.upsert.mockResolvedValue({
      manualCreditMaxAmount: 200, advanceMaxOpenTotal: 400, currency: 'EGP',
      advanceMinCompletedTrips: 10, advanceRequiresTopUp: false,
    });
    prisma.order.count.mockResolvedValue(10);

    const request = await service.create('cap1', { amount: 100, reason: 'Fuel money' });

    expect(request).toMatchObject({ id: 'req1', status: 'PENDING' });
    expect(prisma.advanceRequest.create).toHaveBeenCalledTimes(1);
  });

  it('requires one successful top-up when the setting is enabled', async () => {
    prisma.pricingSettings.upsert.mockResolvedValue({
      manualCreditMaxAmount: 200, advanceMaxOpenTotal: 400, currency: 'EGP',
      advanceMinCompletedTrips: 0, advanceRequiresTopUp: true,
    });
    prisma.topUp.count.mockResolvedValue(0);

    await expect(service.create('cap1', { amount: 100, reason: 'Fuel money' }))
      .rejects.toThrow('يلزم شحن رصيد المحفظة');
    expect(prisma.advanceRequest.create).not.toHaveBeenCalled();

    prisma.topUp.count.mockResolvedValue(1);
    const request = await service.create('cap1', { amount: 100, reason: 'Fuel money' });
    expect(request).toMatchObject({ id: 'req1', status: 'PENDING' });
  });

  it('treats a zero trip requirement as no constraint', async () => {
    prisma.pricingSettings.upsert.mockResolvedValue({
      manualCreditMaxAmount: 200, advanceMaxOpenTotal: 400, currency: 'EGP',
      advanceMinCompletedTrips: 0, advanceRequiresTopUp: false,
    });
    prisma.order.count.mockResolvedValue(0);

    const request = await service.create('cap1', { amount: 100, reason: 'Fuel money' });

    expect(request).toMatchObject({ id: 'req1', status: 'PENDING' });
  });

  it('cancels only the caller own pending request', async () => {
    const result = await service.cancel('cap1', 'req1');

    expect(prisma.advanceRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'req1', captainId: 'cap1', status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
    expect(result).toMatchObject({ id: 'req1' });
  });

  it('404s when there is no pending request to cancel', async () => {
    prisma.advanceRequest.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.cancel('cap1', 'req1')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.advanceRequest.findUnique).not.toHaveBeenCalled();
  });

  it('lists only the caller requests, newest first', async () => {
    await service.list('cap1');

    expect(prisma.advanceRequest.findMany).toHaveBeenCalledWith({
      where: { captainId: 'cap1' },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  });

  it('lists the caller granted advances with the pricing limits', async () => {
    prisma.captainAdvance.findMany.mockResolvedValue([{ id: 'adv1', remainingAmount: 300 }]);
    prisma.captainAdvance.aggregate.mockResolvedValue({ _sum: { remainingAmount: 300 } });

    const result = await service.advances('cap1');

    expect(prisma.captainAdvance.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { captainId: 'cap1' } }),
    );
    // 300 open of a 400 total → 100 left for another advance, and the
    // per-operation cap (200) is not the binding one here.
    expect(result).toEqual({
      items: [{ id: 'adv1', remainingAmount: 300 }],
      perAdvanceMax: 200,
      maxOpenTotal: 400,
      openAdvanceTotal: 300,
      availableNow: 100,
      completedTrips: 0,
      requiredTrips: 0,
      hasSuccessfulTopUp: false,
      requiresTopUp: false,
      eligible: true,
      ineligibleReason: null,
    });
  });

  it('reports how many trips are still missing for eligibility', async () => {
    prisma.pricingSettings.upsert.mockResolvedValue({
      manualCreditMaxAmount: 200, advanceMaxOpenTotal: 400, currency: 'EGP',
      advanceMinCompletedTrips: 5, advanceRequiresTopUp: false,
    });
    prisma.order.count.mockResolvedValue(3);
    prisma.captainAdvance.findMany.mockResolvedValue([]);
    prisma.captainAdvance.aggregate.mockResolvedValue({ _sum: { remainingAmount: null } });

    const result = await service.advances('cap1');

    expect(result).toMatchObject({
      completedTrips: 3,
      requiredTrips: 5,
      eligible: false,
      requiresTopUp: false,
    });
    expect(result.ineligibleReason).toContain('2 رحلة');
  });

  it('reports top-up eligibility from successful top-ups', async () => {
    prisma.pricingSettings.upsert.mockResolvedValue({
      manualCreditMaxAmount: 200, advanceMaxOpenTotal: 400, currency: 'EGP',
      advanceMinCompletedTrips: 0, advanceRequiresTopUp: true,
    });
    prisma.topUp.count.mockResolvedValue(0);
    prisma.captainAdvance.findMany.mockResolvedValue([]);
    prisma.captainAdvance.aggregate.mockResolvedValue({ _sum: { remainingAmount: null } });

    const blocked = await service.advances('cap1');
    expect(blocked).toMatchObject({
      hasSuccessfulTopUp: false,
      requiresTopUp: true,
      eligible: false,
    });
    expect(blocked.ineligibleReason).toContain('يلزم شحن رصيد المحفظة');

    prisma.topUp.count.mockResolvedValue(1);
    const allowed = await service.advances('cap1');
    expect(allowed).toMatchObject({
      hasSuccessfulTopUp: true,
      requiresTopUp: true,
      eligible: true,
      ineligibleReason: null,
    });
  });

  it('caps availableNow at the per-advance limit when there is plenty of headroom', async () => {
    prisma.captainAdvance.findMany.mockResolvedValue([]);
    prisma.captainAdvance.aggregate.mockResolvedValue({ _sum: { remainingAmount: null } });

    const result = await service.advances('cap1');

    expect(result).toEqual({
      items: [],
      perAdvanceMax: 200,
      maxOpenTotal: 400,
      openAdvanceTotal: 0,
      availableNow: 200,
      completedTrips: 0,
      requiredTrips: 0,
      hasSuccessfulTopUp: false,
      requiresTopUp: false,
      eligible: true,
      ineligibleReason: null,
    });
  });

  it('never reports a negative availableNow once open debt is over the cap', async () => {
    prisma.captainAdvance.findMany.mockResolvedValue([]);
    prisma.captainAdvance.aggregate.mockResolvedValue({ _sum: { remainingAmount: 500 } });

    const result = await service.advances('cap1');

    expect(result.availableNow).toBe(0);
  });
});
