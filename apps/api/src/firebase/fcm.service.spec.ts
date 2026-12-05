import { PrismaService } from '../prisma/prisma.service';
import { FirebaseService } from './firebase.service';
import { FcmService } from './fcm.service';

const order = {
  id: 'o1',
  reference: 'WS-1',
  pickupLabel: 'Pickup',
  deliveryLabel: 'Dropoff',
  category: 'GENERAL',
  price: 30,
  distanceKm: 2,
  pickupLatitude: 0,
  pickupLongitude: 0,
  commission: 3,
};

const captains = [
  {
    userId: 'inactive',
    fcmToken: 'TOKEN-INACTIVE',
    status: 'SUSPENDED',
    isOnline: true,
    serviceRadiusKm: '10',
    lastLat: 0,
    lastLng: 0,
  },
  {
    userId: 'no-token',
    fcmToken: null,
    status: 'ACTIVE',
    isOnline: true,
    serviceRadiusKm: '10',
    lastLat: 0,
    lastLng: 0,
  },
  {
    userId: 'offline',
    fcmToken: 'TOKEN-OFFLINE',
    status: 'ACTIVE',
    isOnline: false,
    serviceRadiusKm: '10',
    lastLat: 0,
    lastLng: 0,
  },
  {
    userId: 'no-wallet',
    fcmToken: 'TOKEN-NO-WALLET',
    status: 'ACTIVE',
    isOnline: true,
    serviceRadiusKm: '10',
    lastLat: 0,
    lastLng: 0,
  },
  {
    userId: 'far',
    fcmToken: 'TOKEN-FAR',
    status: 'ACTIVE',
    isOnline: true,
    serviceRadiusKm: '1',
    lastLat: 10,
    lastLng: 10,
  },
  {
    userId: 'ready',
    fcmToken: 'TOKEN-READY',
    status: 'ACTIVE',
    isOnline: true,
    serviceRadiusKm: '10',
    lastLat: 0.001,
    lastLng: 0.001,
  },
];

const allTokens = captains
  .map((captain) => captain.fcmToken)
  .filter(Boolean) as string[];

describe('FcmService.notifyEligibleCaptains', () => {
  let service: FcmService;
  let prismaMock: any;
  let firebaseMock: any;
  let logSpy: jest.SpyInstance;

  beforeEach(() => {
    prismaMock = {
      order: { findUnique: jest.fn().mockResolvedValue(order) },
      pricingSettings: {
        findUnique: jest.fn().mockResolvedValue({ minimumWalletBalance: '0' }),
      },
      captainProfile: {
        findMany: jest.fn().mockResolvedValue(captains),
        findUnique: jest.fn().mockImplementation(async ({ where }: any) => {
          const found = captains.find(
            (captain) => captain.userId === where.userId,
          );
          return found
            ? {
                fcmToken: found.fcmToken,
                isOnline: found.isOnline,
                status: found.status,
                serviceRadiusKm: found.serviceRadiusKm,
              }
            : null;
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      deviceToken: {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      wallet: {
        findUnique: jest
          .fn()
          .mockImplementation(async ({ where }: any) =>
            where.userId === 'no-wallet' ? null : { balance: '100' },
          ),
      },
    };
    firebaseMock = {
      sendNotification: jest.fn().mockResolvedValue(undefined),
      sendDataMessage: jest.fn().mockResolvedValue(undefined),
    };
    service = new FcmService(
      prismaMock as PrismaService,
      firebaseMock as FirebaseService,
    );

    logSpy = jest
      .spyOn((service as any).logger, 'log')
      .mockImplementation(() => undefined);
    jest
      .spyOn((service as any).logger, 'debug')
      .mockImplementation(() => undefined);
    jest
      .spyOn((service as any).logger, 'error')
      .mockImplementation(() => undefined);
    jest
      .spyOn((service as any).logger, 'warn')
      .mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('keeps the eligibility rules and logs every skip reason without tokens', async () => {
    const notified = await service.notifyEligibleCaptains('o1');

    expect(notified).toBe(1);
    expect(firebaseMock.sendDataMessage).toHaveBeenCalledTimes(1);
    expect(firebaseMock.sendNotification).not.toHaveBeenCalled();
    expect(firebaseMock.sendDataMessage).toHaveBeenCalledWith(
      'TOKEN-READY',
      expect.objectContaining({
        type: 'trip_alert',
        orderId: 'o1',
        status: 'SEARCHING_CAPTAIN',
        assigned: 'false',
        offerDurationSeconds: '30',
        title: expect.any(String),
        body: expect.any(String),
      }),
      { ttlSeconds: 30 },
    );

    const logs = logSpy.mock.calls.map((call) => String(call[0])).join(' ');
    expect(logs).toContain(
      'Trip alert summary order=o1 totalCandidates=6 skippedInactive=1 skippedNoToken=1 ' +
        'skippedOffline=1 skippedWallet=1 skippedRadius=1 notified=1',
    );
    // Every active captain that was not notified gets its own reason. Inactive
    // accounts are only a debug line because they are not partially eligible.
    expect(logs).toContain('reason=NO_DEVICE_TOKEN');
    expect(logs).toContain('reason=OFFLINE');
    expect(logs).toContain('reason=WALLET_BELOW_MINIMUM');
    expect(logs).toContain('reason=OUTSIDE_SERVICE_RADIUS');
    expect(logs).not.toContain('reason=ACCOUNT_SUSPENDED');
    for (const token of allTokens) expect(logs).not.toContain(token);
  });

  it('uses the same admin radius band as the live feed', async () => {
    // 0.1 degrees of longitude at the equator is ~11.1 km: beyond the
    // captain's own 9 km but inside the admin minimum of 12 km, so the feed
    // would show it and the push must not be suppressed.
    prismaMock.pricingSettings.findUnique.mockResolvedValue({
      minimumWalletBalance: '0',
      minRadiusKm: '12',
      maxRadiusKm: '15',
    });
    prismaMock.captainProfile.findMany.mockResolvedValue([
      {
        userId: 'band',
        fcmToken: 'TOKEN-BAND',
        status: 'ACTIVE',
        isOnline: true,
        serviceRadiusKm: '9',
        lastLat: 0,
        lastLng: 0.1,
      },
    ]);
    prismaMock.captainProfile.findUnique.mockResolvedValue({
      fcmToken: 'TOKEN-BAND',
      isOnline: true,
      status: 'ACTIVE',
      serviceRadiusKm: '9',
    });

    await expect(service.notifyEligibleCaptains('o1')).resolves.toBe(1);
    expect(firebaseMock.sendDataMessage).toHaveBeenCalledWith(
      'TOKEN-BAND',
      expect.objectContaining({ type: 'trip_alert', orderId: 'o1' }),
      { ttlSeconds: 30 },
    );
  });

  it('sends to every unique DeviceToken and ignores the legacy token', async () => {
    prismaMock.captainProfile.findMany.mockResolvedValue([
      {
        userId: 'ready',
        fcmToken: 'LEGACY-TOKEN',
        status: 'ACTIVE',
        isOnline: true,
        serviceRadiusKm: '10',
        lastLat: 0,
        lastLng: 0,
      },
    ]);
    prismaMock.deviceToken.findMany.mockResolvedValue([
      { userId: 'ready', token: 'DEVICE-A' },
      { userId: 'ready', token: 'DEVICE-B' },
      { userId: 'ready', token: 'DEVICE-A' },
    ]);

    await expect(service.notifyEligibleCaptains('o1')).resolves.toBe(1);

    const sentTokens = firebaseMock.sendDataMessage.mock.calls.map(
      (call: any[]) => call[0],
    );
    expect(sentTokens.sort()).toEqual(['DEVICE-A', 'DEVICE-B']);
    expect(sentTokens).not.toContain('LEGACY-TOKEN');
  });

  it('treats a captain with only DeviceToken rows as reachable', async () => {
    prismaMock.captainProfile.findMany.mockResolvedValue([
      {
        userId: 'ready',
        fcmToken: null,
        status: 'ACTIVE',
        isOnline: true,
        serviceRadiusKm: '10',
        lastLat: 0,
        lastLng: 0,
      },
    ]);
    prismaMock.deviceToken.findMany.mockResolvedValue([
      { userId: 'ready', token: 'DEVICE-ONLY' },
    ]);

    await expect(service.notifyEligibleCaptains('o1')).resolves.toBe(1);

    expect(firebaseMock.sendDataMessage).toHaveBeenCalledWith(
      'DEVICE-ONLY',
      expect.objectContaining({ type: 'trip_alert' }),
      { ttlSeconds: 30 },
    );
    const logs = logSpy.mock.calls.map((call) => String(call[0])).join(' ');
    expect(logs).not.toContain('reason=NO_DEVICE_TOKEN');
  });

  it('deletes only the invalid device token and still reaches the others', async () => {
    prismaMock.captainProfile.findMany.mockResolvedValue([
      {
        userId: 'ready',
        fcmToken: 'LEGACY-TOKEN',
        status: 'ACTIVE',
        isOnline: true,
        serviceRadiusKm: '10',
        lastLat: 0,
        lastLng: 0,
      },
    ]);
    prismaMock.deviceToken.findMany.mockResolvedValue([
      { userId: 'ready', token: 'BAD-TOKEN' },
      { userId: 'ready', token: 'GOOD-TOKEN' },
    ]);
    firebaseMock.sendDataMessage.mockImplementation(async (token: string) => {
      if (token === 'BAD-TOKEN') {
        throw new Error('UNREGISTERED');
      }
    });

    await expect(service.notifyEligibleCaptains('o1')).resolves.toBe(1);

    expect(prismaMock.deviceToken.deleteMany).toHaveBeenCalledWith({
      where: { token: 'BAD-TOKEN' },
    });
    expect(prismaMock.captainProfile.updateMany).toHaveBeenCalledWith({
      where: { userId: 'ready', fcmToken: 'BAD-TOKEN' },
      data: { fcmToken: null },
    });
    expect(firebaseMock.sendDataMessage).toHaveBeenCalledWith(
      'GOOD-TOKEN',
      expect.objectContaining({ type: 'trip_alert' }),
      { ttlSeconds: 30 },
    );
  });

  it('does not fail the whole dispatch when one FCM send rejects', async () => {
    firebaseMock.sendDataMessage.mockRejectedValueOnce(
      new Error('fcm unavailable'),
    );

    await expect(service.notifyEligibleCaptains('o1')).resolves.toBe(0);

    const logs = logSpy.mock.calls.map((call) => String(call[0])).join(' ');
    expect(logs).toContain('notified=0');
    for (const token of allTokens) expect(logs).not.toContain(token);
  });
});

describe('FcmService.sendTestTripAlert', () => {
  let service: FcmService;
  let prismaMock: any;
  let firebaseMock: any;

  beforeEach(() => {
    prismaMock = {
      captainProfile: {
        findUnique: jest.fn().mockResolvedValue({ fcmToken: 'TOKEN-READY' }),
      },
    };
    firebaseMock = {
      sendNotification: jest.fn().mockResolvedValue(undefined),
      sendDataMessage: jest.fn().mockResolvedValue(undefined),
    };
    service = new FcmService(
      prismaMock as PrismaService,
      firebaseMock as FirebaseService,
    );
    jest
      .spyOn((service as any).logger, 'log')
      .mockImplementation(() => undefined);
    jest
      .spyOn((service as any).logger, 'error')
      .mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('sends a trip-alert push with the offer routing hints', async () => {
    await expect(service.sendTestTripAlert('captain-1')).resolves.toEqual({
      sent: true,
    });
    expect(firebaseMock.sendDataMessage).toHaveBeenCalledWith(
      'TOKEN-READY',
      expect.objectContaining({
        type: 'trip_alert',
        status: 'SEARCHING_CAPTAIN',
        assigned: 'false',
        test: 'true',
        offerDurationSeconds: '30',
      }),
      { ttlSeconds: 30 },
    );
  });

  it('reports a missing device token instead of calling FCM', async () => {
    prismaMock.captainProfile.findUnique.mockResolvedValue({ fcmToken: null });

    await expect(service.sendTestTripAlert('captain-1')).resolves.toEqual({
      sent: false,
      reason: 'NO_TOKEN',
    });
    expect(firebaseMock.sendNotification).not.toHaveBeenCalled();
  });
});

describe('FcmService.cancelTripAlert', () => {
  let service: FcmService;
  let prismaMock: any;
  let firebaseMock: any;

  beforeEach(() => {
    prismaMock = {
      order: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ captainId: 'captain-1', reference: 'WS-1' }),
      },
      captainProfile: {
        findUnique: jest.fn().mockResolvedValue({ fcmToken: 'TOKEN-READY' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      deviceToken: {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    firebaseMock = {
      sendNotification: jest.fn().mockResolvedValue(undefined),
      sendDataMessage: jest.fn().mockResolvedValue(undefined),
    };
    service = new FcmService(
      prismaMock as PrismaService,
      firebaseMock as FirebaseService,
    );
    jest
      .spyOn((service as any).logger, 'log')
      .mockImplementation(() => undefined);
    jest
      .spyOn((service as any).logger, 'debug')
      .mockImplementation(() => undefined);
    jest
      .spyOn((service as any).logger, 'error')
      .mockImplementation(() => undefined);
    jest
      .spyOn((service as any).logger, 'warn')
      .mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('sends a data-only cancel so the app can remove the offer notification', async () => {
    await service.cancelTripAlert('o1');

    expect(firebaseMock.sendDataMessage).toHaveBeenCalledWith(
      'TOKEN-READY',
      expect.objectContaining({
        type: 'trip_cancel',
        orderId: 'o1',
        status: 'CANCELLED',
        assigned: 'true',
      }),
      { ttlSeconds: 30 },
    );
    expect(firebaseMock.sendNotification).not.toHaveBeenCalled();
  });

  it('sends the cancel to every unique registered device', async () => {
    prismaMock.deviceToken.findMany.mockResolvedValue([
      { userId: 'captain-1', token: 'DEVICE-A' },
      { userId: 'captain-1', token: 'DEVICE-B' },
      { userId: 'captain-1', token: 'DEVICE-A' },
    ]);

    await service.cancelTripAlert('o1');

    const sentTokens = firebaseMock.sendDataMessage.mock.calls.map(
      (call: any[]) => call[0],
    );
    expect(sentTokens.sort()).toEqual(['DEVICE-A', 'DEVICE-B']);
  });

  it('does nothing when no captain is assigned', async () => {
    prismaMock.order.findUnique.mockResolvedValue({
      captainId: null,
      reference: 'WS-1',
    });

    await service.cancelTripAlert('o1');

    expect(firebaseMock.sendDataMessage).not.toHaveBeenCalled();
  });
});

describe('FcmService device tokens', () => {
  let service: FcmService;
  let prismaMock: any;
  let tx: any;

  beforeEach(() => {
    tx = {
      deviceToken: {
        upsert: jest.fn().mockResolvedValue({}),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      captainProfile: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    prismaMock = {
      deviceToken: {
        findUnique: jest.fn().mockResolvedValue(null),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        count: jest.fn().mockResolvedValue(1),
      },
      captainProfile: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      $transaction: jest.fn(
        async (callback: (client: any) => Promise<unknown>) => callback(tx),
      ),
    };
    service = new FcmService(
      prismaMock as PrismaService,
      {} as FirebaseService,
    );
    jest
      .spyOn((service as any).logger, 'log')
      .mockImplementation(() => undefined);
    jest
      .spyOn((service as any).logger, 'warn')
      .mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('reassigns a token that another account previously owned', async () => {
    prismaMock.deviceToken.findUnique.mockResolvedValue({ userId: 'old-user' });

    await service.registerFcmToken('new-user', ' device-token ', 'android');

    expect(prismaMock.deviceToken.findUnique).toHaveBeenCalledWith({
      where: { token: 'device-token' },
      select: { userId: true },
    });
    expect(tx.captainProfile.updateMany).toHaveBeenCalledWith({
      where: { userId: 'old-user', fcmToken: 'device-token' },
      data: { fcmToken: null },
    });
    expect(tx.deviceToken.upsert).toHaveBeenCalledWith({
      where: { token: 'device-token' },
      create: {
        userId: 'new-user',
        token: 'device-token',
        platform: 'android',
      },
      update: { userId: 'new-user', platform: 'android' },
    });
    expect(tx.captainProfile.updateMany).toHaveBeenCalledWith({
      where: { userId: 'new-user' },
      data: { fcmToken: 'device-token' },
    });
  });

  it('deletes only the current device on logout when a token is sent', async () => {
    await service.clearFcmToken('captain-1', ' device-token ');

    expect(tx.deviceToken.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'captain-1', token: 'device-token' },
    });
    expect(tx.captainProfile.updateMany).toHaveBeenCalledWith({
      where: { userId: 'captain-1', fcmToken: 'device-token' },
      data: { fcmToken: null },
    });
  });

  it('reports a token as registered only for the owning user', async () => {
    await expect(
      service.isDeviceTokenRegistered('captain-1', ' device-token '),
    ).resolves.toBe(true);
    expect(prismaMock.deviceToken.count).toHaveBeenCalledWith({
      where: { userId: 'captain-1', token: 'device-token' },
    });

    prismaMock.deviceToken.count.mockResolvedValue(0);
    await expect(
      service.isDeviceTokenRegistered('captain-1', 'device-token'),
    ).resolves.toBe(false);

    await expect(
      service.isDeviceTokenRegistered('captain-1', '   '),
    ).resolves.toBe(false);
  });

  it('clears every device for a legacy logout without a token', async () => {
    await service.clearFcmToken('captain-1');

    expect(tx.deviceToken.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'captain-1' },
    });
    expect(tx.captainProfile.updateMany).toHaveBeenCalledWith({
      where: { userId: 'captain-1' },
      data: { fcmToken: null },
    });
  });
});

describe('FcmService.notifyUser', () => {
  let service: FcmService;
  let prismaMock: any;
  let firebaseMock: any;

  beforeEach(() => {
    prismaMock = {
      deviceToken: {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    firebaseMock = {
      sendMulticast: jest.fn().mockResolvedValue({
        successCount: 1,
        failureCount: 0,
        invalidTokens: [],
      }),
    };
    service = new FcmService(
      prismaMock as PrismaService,
      firebaseMock as FirebaseService,
    );
    jest
      .spyOn((service as any).logger, 'warn')
      .mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('pushes to every registered device and drops invalid tokens', async () => {
    prismaMock.deviceToken.findMany.mockResolvedValue([
      { token: 'device-1' },
      { token: 'device-2' },
    ]);
    firebaseMock.sendMulticast.mockResolvedValue({
      successCount: 1,
      failureCount: 1,
      invalidTokens: ['device-2'],
    });

    await service.notifyUser('client-1', 'عنوان', 'نص', {
      type: 'order_completed',
      orderId: 'o1',
    });

    expect(firebaseMock.sendMulticast).toHaveBeenCalledWith(
      ['device-1', 'device-2'],
      'عنوان',
      'نص',
      { type: 'order_completed', orderId: 'o1' },
    );
    expect(prismaMock.deviceToken.deleteMany).toHaveBeenCalledWith({
      where: { token: { in: ['device-2'] } },
    });
  });

  it('does nothing when the user has no registered device', async () => {
    await service.notifyUser('client-1', 'عنوان', 'نص');

    expect(firebaseMock.sendMulticast).not.toHaveBeenCalled();
  });

  it('swallows push failures so the caller flow keeps working', async () => {
    prismaMock.deviceToken.findMany.mockRejectedValue(new Error('db down'));

    await expect(
      service.notifyUser('client-1', 'عنوان', 'نص'),
    ).resolves.toBeUndefined();
  });
});
