import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { FirebaseService } from './firebase.service';

jest.mock('firebase-admin/app', () => ({
  initializeApp: jest.fn().mockReturnValue({ name: '[DEFAULT]' }),
  cert: jest.fn(),
  getApps: jest.fn().mockReturnValue([]),
}));

jest.mock('firebase-admin/auth', () => ({
  getAuth: jest.fn().mockReturnValue({
    createCustomToken: jest.fn().mockResolvedValue('mock-custom-token'),
    verifyIdToken: jest
      .fn()
      .mockResolvedValue({ uid: 'test-uid', role: 'CLIENT' }),
  }),
}));

jest.mock('firebase-admin/database', () => ({
  getDatabase: jest.fn().mockReturnValue({ ref: jest.fn() }),
  Database: jest.fn(),
}));

jest.mock('firebase-admin/messaging', () => ({ getMessaging: jest.fn() }));

describe('FirebaseService', () => {
  let service: FirebaseService;
  let sendMock: jest.Mock;
  let sendEachForMulticastMock: jest.Mock;
  const serviceAccountPath = require.resolve('../../package.json');

  const mockConfig = { get: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    (getApps as jest.Mock).mockReturnValue([]);
    sendMock = jest.fn().mockResolvedValue(undefined);
    sendEachForMulticastMock = jest.fn().mockResolvedValue({
      successCount: 0,
      failureCount: 0,
      responses: [],
    });
    (getMessaging as jest.Mock).mockReturnValue({
      send: sendMock,
      sendEachForMulticast: sendEachForMulticastMock,
    });
    mockConfig.get.mockReturnValue(undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FirebaseService,
        { provide: ConfigService, useValue: mockConfig },
      ],
    }).compile();

    service = module.get<FirebaseService>(FirebaseService);
  });

  const configureAccount = (path: string = serviceAccountPath) => {
    mockConfig.get.mockImplementation((key: string) =>
      key === 'FIREBASE_SERVICE_ACCOUNT_PATH' ? path : undefined,
    );
  };

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('warns only once and stays usable when the service account path is missing', () => {
    const warn = jest
      .spyOn((service as any).logger, 'warn')
      .mockImplementation(() => undefined);

    service.onModuleInit();
    service.onModuleInit();

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('FIREBASE_SERVICE_ACCOUNT_PATH');
    expect(service.isInitialized()).toBe(false);
    expect(service.getMessaging()).toBeNull();
  });

  it('initializes FCM even when CHAT_ENABLED is false', () => {
    mockConfig.get.mockImplementation((key: string) =>
      key === 'CHAT_ENABLED'
        ? false
        : key === 'FIREBASE_SERVICE_ACCOUNT_PATH'
          ? serviceAccountPath
          : undefined,
    );

    service.onModuleInit();

    expect(initializeApp).toHaveBeenCalledTimes(1);
    expect(service.isInitialized()).toBe(true);
    expect(service.getMessaging()).toBeTruthy();
  });

  it('fails soft without throwing when the configured path is invalid, without logging the path', () => {
    const error = jest
      .spyOn((service as any).logger, 'error')
      .mockImplementation(() => undefined);
    const invalidPath = '/secret/service-account.json';
    configureAccount(invalidPath);

    expect(() => service.onModuleInit()).not.toThrow();
    expect(service.isInitialized()).toBe(false);
    expect(error.mock.calls.join(' ')).not.toContain(invalidPath);
    expect(error.mock.calls.join(' ')).toContain('source=path stage=read');
  });

  it('converts literal \\n in private_key before cert when credentials come from env JSON', () => {
    const error = jest
      .spyOn((service as any).logger, 'error')
      .mockImplementation(() => undefined);
    const rawPrivateKey = 'SENTINEL_KEY_FIRST_LINE\\nSENTINEL_KEY_SECOND_LINE';
    mockConfig.get.mockImplementation((key: string) =>
      key === 'FIREBASE_SERVICE_ACCOUNT_JSON'
        ? JSON.stringify({
            project_id: 'demo-project',
            client_email: 'demo@example.test',
            private_key: rawPrivateKey,
          })
        : undefined,
    );

    service.onModuleInit();

    expect(initializeApp).toHaveBeenCalledTimes(1);
    expect(cert).toHaveBeenCalledWith(
      expect.objectContaining({
        private_key: 'SENTINEL_KEY_FIRST_LINE\nSENTINEL_KEY_SECOND_LINE',
      }),
    );
    expect(error).not.toHaveBeenCalled();
    expect(service.isInitialized()).toBe(true);
  });

  it('reports stage=parse for invalid JSON without logging any of the content', () => {
    const error = jest
      .spyOn((service as any).logger, 'error')
      .mockImplementation(() => undefined);
    const malformedJson = '{"private_key":"SENTINEL_INVALID_JSON_DO_NOT_LOG"';
    mockConfig.get.mockImplementation((key: string) =>
      key === 'FIREBASE_SERVICE_ACCOUNT_JSON' ? malformedJson : undefined,
    );

    expect(() => service.onModuleInit()).not.toThrow();

    expect(service.isInitialized()).toBe(false);
    expect(cert).not.toHaveBeenCalled();
    expect(error.mock.calls.join(' ')).toContain('source=env-json stage=parse');
    expect(error.mock.calls.join(' ')).not.toContain(
      'SENTINEL_INVALID_JSON_DO_NOT_LOG',
    );
  });

  it('skips a push when Firebase is not initialized instead of crashing the caller', async () => {
    const warn = jest
      .spyOn((service as any).logger, 'warn')
      .mockImplementation(() => undefined);

    await expect(
      service.sendNotification('captain-token', 'title', 'body', {
        type: 'trip_alert',
      }),
    ).resolves.toBeUndefined();

    expect(sendMock).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
  });

  it('sends the trip alert with the exact channel, sound and data payload', async () => {
    configureAccount();
    service.onModuleInit();

    await service.sendNotification(
      'captain-token',
      'طلب جديد',
      'تفاصيل الطلب',
      {
        type: 'trip_alert',
        orderId: 'o1',
      },
    );

    expect(sendMock).toHaveBeenCalledWith({
      token: 'captain-token',
      notification: { title: 'طلب جديد', body: 'تفاصيل الطلب' },
      data: { type: 'trip_alert', orderId: 'o1' },
      android: {
        priority: 'high',
        notification: {
          channelId: 'trip_alerts_v2',
          priority: 'max',
          defaultSound: false,
          sound: 'trip_alert_sound',
          defaultVibrateTimings: false,
          vibrateTimingsMillis: [0, 500, 200, 500],
        },
      },
      apns: {
        payload: {
          aps: {
            sound: 'trip_alert_sound.wav',
            'content-available': 1,
          },
        },
      },
    });
  });

  it('sends a data-only trip offer with high priority and a short TTL', async () => {
    configureAccount();
    service.onModuleInit();

    await service.sendDataMessage(
      'captain-token',
      { type: 'trip_alert', orderId: 'o1', title: 'طلب جديد' },
      { ttlSeconds: 30 },
    );

    expect(sendMock).toHaveBeenCalledWith({
      token: 'captain-token',
      data: { type: 'trip_alert', orderId: 'o1', title: 'طلب جديد' },
      android: { priority: 'high', ttl: 30000 },
      apns: {
        payload: { aps: { 'content-available': 1 } },
        headers: expect.objectContaining({
          'apns-priority': '5',
          'apns-push-type': 'background',
        }),
      },
    });
    expect(sendMock.mock.calls[0][0]).not.toHaveProperty('notification');
  });

  it('returns null for database when not initialized', () => {
    expect(service.getDatabase()).toBeNull();
  });

  it('skips multicast without FCM and reports every token as failed', async () => {
    const warn = jest
      .spyOn((service as any).logger, 'warn')
      .mockImplementation(() => undefined);

    await expect(
      service.sendMulticast(['a', 'b'], 'title', 'body', {
        type: 'app_update',
      }),
    ).resolves.toEqual({ successCount: 0, failureCount: 2, invalidTokens: [] });

    expect(sendEachForMulticastMock).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
  });

  it('sends a multicast on the app_updates channel and returns invalid tokens', async () => {
    configureAccount();
    service.onModuleInit();
    sendEachForMulticastMock.mockResolvedValue({
      successCount: 1,
      failureCount: 2,
      responses: [
        { success: true },
        {
          success: false,
          error: { code: 'messaging/registration-token-not-registered' },
        },
        { success: false, error: { code: 'messaging/invalid-argument' } },
      ],
    });

    const result = await service.sendMulticast(
      ['valid', 'stale', 'broken'],
      'تحديث جديد',
      'الإصدار 1.0.3 متاح',
      { type: 'app_update', version: '1.0.3' },
      { channelId: 'app_updates' },
    );

    expect(result).toEqual({
      successCount: 1,
      failureCount: 2,
      invalidTokens: ['stale', 'broken'],
    });
    expect(sendEachForMulticastMock).toHaveBeenCalledWith(
      expect.objectContaining({
        tokens: ['valid', 'stale', 'broken'],
        data: { type: 'app_update', version: '1.0.3' },
        android: {
          priority: 'high',
          notification: {
            channelId: 'app_updates',
            priority: 'high',
            defaultSound: true,
          },
        },
      }),
    );
  });

  it('keeps transient multicast failures out of the invalid-token list', async () => {
    configureAccount();
    service.onModuleInit();
    sendEachForMulticastMock.mockResolvedValue({
      successCount: 0,
      failureCount: 1,
      responses: [
        { success: false, error: { code: 'messaging/internal-error' } },
      ],
    });

    const result = await service.sendMulticast(['t1'], 't', 'b');

    expect(result.invalidTokens).toEqual([]);
    expect(result.failureCount).toBe(1);
  });
});
