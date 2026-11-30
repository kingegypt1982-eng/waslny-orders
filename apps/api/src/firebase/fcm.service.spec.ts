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
  { userId: 'inactive', fcmToken: 'TOKEN-INACTIVE', status: 'SUSPENDED', isOnline: true, serviceRadiusKm: '10', lastLat: 0, lastLng: 0 },
  { userId: 'no-token', fcmToken: null, status: 'ACTIVE', isOnline: true, serviceRadiusKm: '10', lastLat: 0, lastLng: 0 },
  { userId: 'offline', fcmToken: 'TOKEN-OFFLINE', status: 'ACTIVE', isOnline: false, serviceRadiusKm: '10', lastLat: 0, lastLng: 0 },
  { userId: 'no-wallet', fcmToken: 'TOKEN-NO-WALLET', status: 'ACTIVE', isOnline: true, serviceRadiusKm: '10', lastLat: 0, lastLng: 0 },
  { userId: 'far', fcmToken: 'TOKEN-FAR', status: 'ACTIVE', isOnline: true, serviceRadiusKm: '1', lastLat: 10, lastLng: 10 },
  { userId: 'ready', fcmToken: 'TOKEN-READY', status: 'ACTIVE', isOnline: true, serviceRadiusKm: '10', lastLat: 0.001, lastLng: 0.001 },
];

const allTokens = captains.map((captain) => captain.fcmToken).filter(Boolean) as string[];

describe('FcmService.notifyEligibleCaptains', () => {
  let service: FcmService;
  let prismaMock: any;
  let firebaseMock: any;
  let logSpy: jest.SpyInstance;

  beforeEach(() => {
    prismaMock = {
      order: { findUnique: jest.fn().mockResolvedValue(order) },
      pricingSettings: { findUnique: jest.fn().mockResolvedValue({ minimumWalletBalance: '0' }) },
      captainProfile: {
        findMany: jest.fn().mockResolvedValue(captains),
        findUnique: jest.fn().mockImplementation(async ({ where }: any) => {
          const found = captains.find((captain) => captain.userId === where.userId);
          return found
            ? {
                fcmToken: found.fcmToken,
                isOnline: found.isOnline,
                status: found.status,
                serviceRadiusKm: found.serviceRadiusKm,
              }
            : null;
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      wallet: {
        findUnique: jest.fn().mockImplementation(async ({ where }: any) =>
          where.userId === 'no-wallet' ? null : { balance: '100' },
        ),
      },
    };
    firebaseMock = { sendNotification: jest.fn().mockResolvedValue(undefined) };
    service = new FcmService(prismaMock as PrismaService, firebaseMock as FirebaseService);

    logSpy = jest.spyOn((service as any).logger, 'log').mockImplementation(() => undefined);
    jest.spyOn((service as any).logger, 'debug').mockImplementation(() => undefined);
    jest.spyOn((service as any).logger, 'error').mockImplementation(() => undefined);
    jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('keeps the eligibility rules and logs every skip reason without tokens', async () => {
    const notified = await service.notifyEligibleCaptains('o1');

    expect(notified).toBe(1);
    expect(firebaseMock.sendNotification).toHaveBeenCalledTimes(1);
    expect(firebaseMock.sendNotification).toHaveBeenCalledWith(
      'TOKEN-READY',
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ type: 'trip_alert', orderId: 'o1' }),
    );

    const logs = logSpy.mock.calls.map((call) => String(call[0])).join(' ');
    expect(logs).toContain(
      'Trip alert summary order=o1 totalCandidates=6 skippedInactive=1 skippedNoToken=1 ' +
        'skippedOffline=1 skippedWallet=1 skippedRadius=1 notified=1',
    );
    for (const token of allTokens) expect(logs).not.toContain(token);
  });

  it('does not fail the whole dispatch when one FCM send rejects', async () => {
    firebaseMock.sendNotification.mockRejectedValueOnce(new Error('fcm unavailable'));

    await expect(service.notifyEligibleCaptains('o1')).resolves.toBe(0);

    const logs = logSpy.mock.calls.map((call) => String(call[0])).join(' ');
    expect(logs).toContain('notified=0');
    for (const token of allTokens) expect(logs).not.toContain(token);
  });
});
