import {
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHmac } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { buildSignaturePayload } from './kashier-signature';
import { KashierClient } from './kashier.client';
import { PAYMENT_RETURN_PATH } from './payment-return-url';
import { TopUpsService } from './topups.service';

const TEST_API_KEY = 'test-payment-api-key';

function signWebhook(data: Record<string, unknown>): string {
  const keys = data.signatureKeys as string[];
  return createHmac('sha256', TEST_API_KEY).update(buildSignaturePayload(data, keys)).digest('hex');
}

function webhookData(overrides: Record<string, unknown> = {}) {
  return {
    merchantOrderId: 'topup_abc123',
    kashierOrderId: 'kash-1',
    orderReference: 'TEST-1',
    transactionId: 'TX-1',
    status: 'SUCCESS',
    method: 'card',
    channel: 'online',
    amount: 200,
    currency: 'EGP',
    transactionResponseCode: '00',
    signatureKeys: [
      'amount', 'channel', 'currency', 'kashierOrderId', 'merchantOrderId',
      'method', 'orderReference', 'status', 'transactionId', 'transactionResponseCode',
    ],
    ...overrides,
  };
}

function p2002(target: string[]) {
  return Object.assign(new Error('Unique constraint failed'), { code: 'P2002', meta: { target } });
}

describe('TopUpsService (Kashier sandbox, all network mocked)', () => {
  const tx = {
    topUp: { updateMany: jest.fn() },
    wallet: { update: jest.fn(), updateMany: jest.fn(), findUnique: jest.fn() },
    walletTransaction: { create: jest.fn() },
    captainAdvance: { findMany: jest.fn(), update: jest.fn() },
    advanceRecovery: { createMany: jest.fn() },
  };
  const prisma = {
    $transaction: jest.fn(async (callback: any) => callback(tx)),
    captainProfile: { findUnique: jest.fn() },
    pricingSettings: { upsert: jest.fn() },
    user: { findUnique: jest.fn() },
    topUp: { create: jest.fn(), update: jest.fn(), findUnique: jest.fn(), findFirst: jest.fn(), updateMany: jest.fn(), findMany: jest.fn() },
    wallet: { update: jest.fn() },
    walletTransaction: { create: jest.fn() },
  };
  const kashier = {
    createSession: jest.fn(),
    getTransactionStatus: jest.fn(),
    getOrderByMerchantRef: jest.fn(),
    verifyWebhook: jest.fn(),
    webhookUrl: 'https://tunnel.test/webhooks/kashier',
    redirectUrl: 'https://app.test/payment-redirect',
  };

  const notifications = { create: jest.fn().mockResolvedValue({ id: 'n1' }) };
  const service = new TopUpsService(
    prisma as unknown as PrismaService,
    kashier as unknown as KashierClient,
    notifications as any,
  );

  const ENV_KEYS = ['CLIENT_ORIGIN', 'CORS_ORIGINS', 'NODE_ENV'] as const;
  const savedEnv: Record<string, string | undefined> = {};

  beforeAll(() => {
    for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  });

  afterAll(() => {
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  beforeEach(() => {
    jest.clearAllMocks();
    tx.topUp.updateMany.mockReset();
    tx.walletTransaction.create.mockReset();
    tx.captainAdvance.update.mockReset();
    kashier.redirectUrl = 'https://app.test/payment-redirect';
    for (const key of ENV_KEYS) delete process.env[key];
    prisma.$transaction.mockImplementation(async (callback: any) => callback(tx));
    prisma.pricingSettings.upsert.mockResolvedValue({ minTopUpAmount: 50, maxTopUpAmount: 10000, paymentFeePercent: 2.5, paymentFeeFixed: 0 });
    prisma.topUp.findFirst.mockResolvedValue(null);
    tx.captainAdvance.findMany.mockResolvedValue([]);
    tx.advanceRecovery.createMany.mockResolvedValue({ count: 0 });
    tx.wallet.findUnique.mockResolvedValue({ balance: 0 });
    tx.wallet.updateMany.mockResolvedValue({ count: 1 });
  });

  function stubPendingTopUp() {
    prisma.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    prisma.user.findUnique.mockResolvedValue({ email: 'cap@test.com' });
    prisma.topUp.create.mockImplementation(async ({ data }: any) => ({ id: 't1', status: 'PENDING', ...data }));
    kashier.createSession.mockResolvedValue({ sessionId: 'sess-1', checkoutUrl: 'https://pay.test/sess-1' });
  }

  it('creates a PENDING top-up and returns the checkout URL and id', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    prisma.user.findUnique.mockResolvedValue({ email: 'cap@test.com' });
    prisma.topUp.create.mockImplementation(async ({ data }: any) => ({ id: 't1', status: 'PENDING', ...data }));
    kashier.createSession.mockResolvedValue({ sessionId: 'sess-1', checkoutUrl: 'https://pay.test/sess-1' });

    // 200 credit at 2.5% + 0 fixed -> 200 / 0.975 = 205.128... -> charge 205.13
    const result = await service.createTopUp('cap1', 200);

    expect(result).toEqual({ topUpId: 't1', checkoutUrl: 'https://pay.test/sess-1', creditAmount: 200, chargeAmount: 205.13, feeAmount: 5.13 });
    expect(kashier.createSession).toHaveBeenCalledWith({
      amount: '205.13',
      currency: 'EGP',
      orderRef: expect.stringMatching(/^topup_[0-9a-f]{32}$/),
      description: expect.stringContaining('topup_'),
      redirectUrl: 'https://app.test/payment-redirect',
      customer: { email: 'cap@test.com', reference: 'cap1' },
    });
    expect(prisma.topUp.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'cap1', amount: 200, providerOrderRef: expect.any(String),
        feePercent: 2.5, feeFixed: 0,
      }),
    });
    const stored = prisma.topUp.create.mock.calls[0][0].data;
    expect(stored.creditAmount.toFixed(2)).toBe('200.00');
    expect(stored.chargeAmount.toFixed(2)).toBe('205.13');
    expect(stored.feeAmount.toFixed(2)).toBe('5.13');
  });

  it('prefers the configured .env return URL verbatim over the request origin', async () => {
    stubPendingTopUp();
    process.env.CORS_ORIGINS = 'http://localhost:5173';
    kashier.redirectUrl = 'https://tunnel.test/api/v1/payment-return';

    await service.createTopUp('cap1', 200, 'http://localhost:5173');

    expect(kashier.createSession).toHaveBeenCalledWith(
      expect.objectContaining({ redirectUrl: 'https://tunnel.test/api/v1/payment-return' }),
    );
  });

  it('sends the payer to the API return page on the allow-listed request origin', async () => {
    stubPendingTopUp();
    kashier.redirectUrl = '';
    process.env.CORS_ORIGINS = 'http://localhost:5173,http://localhost:5174';

    await service.createTopUp('cap1', 200, 'http://localhost:5173');

    expect(kashier.createSession).toHaveBeenCalledWith(
      expect.objectContaining({ redirectUrl: `http://localhost:5173${PAYMENT_RETURN_PATH}` }),
    );
  });

  it('ignores an Origin outside the allow-list and uses CLIENT_ORIGIN', async () => {
    stubPendingTopUp();
    kashier.redirectUrl = '';
    process.env.CORS_ORIGINS = 'http://localhost:5173';
    process.env.CLIENT_ORIGIN = 'http://localhost:5173';

    await service.createTopUp('cap1', 200, 'https://evil.example/phish?next=1');

    expect(kashier.createSession).toHaveBeenCalledWith(
      expect.objectContaining({ redirectUrl: `http://localhost:5173${PAYMENT_RETURN_PATH}` }),
    );
  });

  it('rejects a custom-scheme return URL before creating a top-up', async () => {
    stubPendingTopUp();
    kashier.redirectUrl = 'myapp://wallet/topup-result';

    await expect(service.createTopUp('cap1', 200)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(prisma.topUp.create).not.toHaveBeenCalled();
    expect(kashier.createSession).not.toHaveBeenCalled();
  });

  it('reuses a recent PENDING top-up instead of creating a duplicate', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    prisma.topUp.findFirst.mockResolvedValue({
      id: 'existing',
      creditAmount: new Prisma.Decimal('200.00'),
      chargeAmount: new Prisma.Decimal('205.13'),
      feeAmount: new Prisma.Decimal('5.13'),
      checkoutUrl: 'https://pay.test/existing',
    });

    const result = await service.createTopUp('cap1', 200);

    expect(result).toEqual({
      topUpId: 'existing',
      checkoutUrl: 'https://pay.test/existing',
      creditAmount: 200,
      chargeAmount: 205.13,
      feeAmount: 5.13,
    });
    expect(prisma.topUp.create).not.toHaveBeenCalled();
    expect(kashier.createSession).not.toHaveBeenCalled();
  });

  it('simulates a development success only once for a pending top-up', async () => {
    process.env.NODE_ENV = 'development';
    prisma.topUp.findUnique
      .mockResolvedValueOnce({ ...pendingTopUp })
      .mockResolvedValueOnce({ ...pendingTopUp, status: 'SUCCEEDED' });
    tx.topUp.updateMany.mockResolvedValue({ count: 1 });

    const first = await service.simulateDevelopmentSuccess('cap1', 't1');
    const replay = await service.simulateDevelopmentSuccess('cap1', 't1');

    expect(first).toEqual({ status: 'SUCCEEDED', credited: true });
    expect(replay).toEqual({ status: 'SUCCEEDED', credited: false });
    expect(tx.wallet.update).toHaveBeenCalledTimes(1);
    expect(tx.walletTransaction.create).toHaveBeenCalledTimes(1);
    expect(tx.topUp.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ providerTransactionId: 'development_t1' }),
    }));
  });

  it.each([undefined, 'test', 'production'])(
    'disables development top-up simulation when NODE_ENV is %s',
    async (nodeEnv) => {
      if (nodeEnv) process.env.NODE_ENV = nodeEnv;

      await expect(service.simulateDevelopmentSuccess('cap1', 't1')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(prisma.topUp.findUnique).not.toHaveBeenCalled();
    },
  );

  it('rejects amounts outside the admin-configured limits', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE' });

    await expect(service.createTopUp('cap1', 10)).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(service.createTopUp('cap1', 50000)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(prisma.topUp.create).not.toHaveBeenCalled();
    expect(kashier.createSession).not.toHaveBeenCalled();
  });

  it('rejects non-captains and unapproved captains', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue(null);
    await expect(service.createTopUp('x', 200)).rejects.toBeInstanceOf(ForbiddenException);

    prisma.captainProfile.findUnique.mockResolvedValue({ status: 'PENDING' });
    await expect(service.createTopUp('x', 200)).rejects.toBeInstanceOf(ForbiddenException);
    expect(kashier.createSession).not.toHaveBeenCalled();
  });

  it('marks the top-up FAILED when Kashier is unreachable', async () => {
    prisma.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    prisma.topUp.create.mockImplementation(async ({ data }: any) => ({ id: 't1', status: 'PENDING', ...data }));
    kashier.createSession.mockRejectedValue(new Error('socket hangup'));

    await expect(service.createTopUp('cap1', 200)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(prisma.topUp.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: expect.objectContaining({ status: 'FAILED' }),
    });
  });

  it('rejects webhooks with an invalid signature before any processing', async () => {
    kashier.verifyWebhook.mockReturnValue(false);

    await expect(service.handleWebhook('bogus', { data: webhookData() })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(prisma.topUp.findUnique).not.toHaveBeenCalled();
  });

  const pendingTopUp = { id: 't1', userId: 'cap1', amount: 200, creditAmount: 200, chargeAmount: 200, feeAmount: 0, feePercent: 2.5, feeFixed: 0, currency: 'EGP', status: 'PENDING', providerOrderRef: 'topup_abc123' };

  const pending50 = { ...pendingTopUp, amount: 50, creditAmount: 50, chargeAmount: 53.61, feeAmount: 3.61 };
  const ledgerRows = () => tx.walletTransaction.create.mock.calls.map((call: any[]) => call[0].data);

  function setup50() {
    kashier.verifyWebhook.mockReturnValue(true);
    prisma.topUp.findUnique.mockResolvedValue({ ...pending50 });
    kashier.getTransactionStatus.mockResolvedValue({ status: 'SUCCESS' });
    tx.topUp.updateMany.mockResolvedValue({ count: 1 });
  }

  function validSetup() {
    kashier.verifyWebhook.mockReturnValue(true);
    prisma.topUp.findUnique.mockResolvedValue({ ...pendingTopUp });
    kashier.getTransactionStatus.mockResolvedValue({ status: 'SUCCESS' });
    tx.topUp.updateMany.mockResolvedValue({ count: 1 });
  }

  it('credits the wallet exactly once on a successful webhook', async () => {
    validSetup();

    const first = await service.handleWebhook('sig', { data: webhookData() });
    expect(first).toEqual({ acknowledged: true });
    expect(tx.wallet.update).toHaveBeenCalledWith({
      where: { userId: 'cap1' },
      data: { balance: { increment: expect.anything() } },
    });
    expect(tx.walletTransaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 'cap1', topUpId: 't1', type: 'TOP_UP' }),
    });

    // Replay of the same event: the TopUp is SUCCEEDED now, nothing moves.
    jest.clearAllMocks();
    prisma.topUp.findUnique.mockResolvedValue({ ...pendingTopUp, status: 'SUCCEEDED' });

    const second = await service.handleWebhook('sig', { data: webhookData() });
    expect(second).toEqual({ acknowledged: true });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('repays at most the top-up credit from open advances', async () => {
    validSetup();
    tx.captainAdvance.findMany.mockResolvedValue([
      { id: 'adv1', remainingAmount: new Prisma.Decimal(300) },
    ]);
    tx.advanceRecovery.createMany.mockResolvedValue({ count: 1 });
    tx.wallet.findUnique.mockResolvedValue({ balance: new Prisma.Decimal(500) });

    await service.handleWebhook('sig', { data: webhookData() });

    expect(tx.advanceRecovery.createMany.mock.calls[0][0].data[0].amount.toFixed(2)).toBe('200.00');
    expect(tx.wallet.updateMany).toHaveBeenCalledWith({
      where: { userId: 'cap1', balance: { gte: expect.anything() } },
      data: { balance: { decrement: expect.anything() } },
    });
    expect(tx.wallet.updateMany.mock.calls[0][0].data.balance.decrement.toFixed(2)).toBe('200.00');
    const recoveryLedger = tx.walletTransaction.create.mock.calls
      .map((call) => call[0].data)
      .find((row) => row.type === 'ADVANCE_RECOVERY');
    expect(recoveryLedger).toMatchObject({ userId: 'cap1', advanceId: 'adv1' });
    expect(recoveryLedger).not.toHaveProperty('topUpId');
    expect(recoveryLedger!.amount.toFixed(2)).toBe('-200.00');
    const update = tx.captainAdvance.update.mock.calls[0][0];
    expect(update.data.remainingAmount.toFixed(2)).toBe('100.00');
    expect(update.data.status).toBe('OPEN');
  });

  it('marks an advance RECOVERED when the top-up covers the full debt', async () => {
    validSetup();
    tx.captainAdvance.findMany.mockResolvedValue([
      { id: 'adv1', remainingAmount: new Prisma.Decimal(150) },
    ]);
    tx.advanceRecovery.createMany.mockResolvedValue({ count: 1 });
    tx.wallet.findUnique.mockResolvedValue({ balance: new Prisma.Decimal(150) });

    await service.handleWebhook('sig', { data: webhookData() });

    expect(tx.advanceRecovery.createMany.mock.calls[0][0].data[0].amount.toFixed(2)).toBe('150.00');
    const update = tx.captainAdvance.update.mock.calls[0][0];
    expect(update.data.remainingAmount.toFixed(2)).toBe('0.00');
    expect(update.data.status).toBe('RECOVERED');
    expect(update.data.recoveredAt).toBeInstanceOf(Date);
  });

  it('A: a top-up larger than the open advance recovers only the debt', async () => {
    setup50();
    tx.captainAdvance.findMany.mockResolvedValue([{ id: 'adv1', remainingAmount: new Prisma.Decimal(20) }]);
    tx.advanceRecovery.createMany.mockResolvedValue({ count: 1 });
    tx.wallet.findUnique.mockResolvedValue({ balance: new Prisma.Decimal(59.94) });

    await service.handleWebhook('sig', { data: webhookData({ amount: 53.61 }) });

    const rows = ledgerRows();
    expect(rows.find((r: any) => r.type === 'TOP_UP')).toMatchObject({ topUpId: 't1' });
    const recovery = rows.find((r: any) => r.type === 'ADVANCE_RECOVERY');
    expect(recovery).toMatchObject({ userId: 'cap1', advanceId: 'adv1' });
    expect(recovery).not.toHaveProperty('topUpId');
    expect(recovery.amount.toFixed(2)).toBe('-20.00');
    expect(tx.wallet.update.mock.calls[0][0].data.balance.increment.toFixed(2)).toBe('50.00');
    expect(tx.wallet.updateMany.mock.calls[0][0].data.balance.decrement.toFixed(2)).toBe('20.00');
    expect(tx.captainAdvance.update.mock.calls[0][0].data.remainingAmount.toFixed(2)).toBe('0.00');
    expect(tx.captainAdvance.update.mock.calls[0][0].data.status).toBe('RECOVERED');
  });

  it('B: a top-up smaller than the open advance recovers only the credit', async () => {
    setup50();
    tx.captainAdvance.findMany.mockResolvedValue([{ id: 'adv1', remainingAmount: new Prisma.Decimal(80) }]);
    tx.advanceRecovery.createMany.mockResolvedValue({ count: 1 });
    tx.wallet.findUnique.mockResolvedValue({ balance: new Prisma.Decimal(59.94) });

    await service.handleWebhook('sig', { data: webhookData({ amount: 53.61 }) });

    const recovery = ledgerRows().find((r: any) => r.type === 'ADVANCE_RECOVERY');
    expect(recovery.amount.toFixed(2)).toBe('-50.00');
    expect(tx.wallet.updateMany.mock.calls[0][0].data.balance.decrement.toFixed(2)).toBe('50.00');
    expect(tx.captainAdvance.update.mock.calls[0][0].data.remainingAmount.toFixed(2)).toBe('30.00');
    expect(tx.captainAdvance.update.mock.calls[0][0].data.status).toBe('OPEN');
  });

  it('C: an unapproved advance request never deducts anything', async () => {
    setup50();
    tx.captainAdvance.findMany.mockResolvedValue([]); // request is PENDING, no CaptainAdvance row

    await service.handleWebhook('sig', { data: webhookData({ amount: 53.61 }) });

    expect(tx.wallet.update).toHaveBeenCalledTimes(1);
    expect(tx.wallet.updateMany).not.toHaveBeenCalled();
    expect(tx.advanceRecovery.createMany).not.toHaveBeenCalled();
    expect(ledgerRows().map((r: any) => r.type)).toEqual(['TOP_UP']);
  });

  it('D: a top-up with no advance credits the full net amount', async () => {
    setup50();
    tx.captainAdvance.findMany.mockResolvedValue([]);

    await service.handleWebhook('sig', { data: webhookData({ amount: 53.61 }) });

    expect(tx.wallet.update.mock.calls[0][0].data.balance.increment.toFixed(2)).toBe('50.00');
    expect(tx.wallet.updateMany).not.toHaveBeenCalled();
    expect(ledgerRows().map((r: any) => r.type)).toEqual(['TOP_UP']);
  });

  it('repays multiple open advances oldest first', async () => {
    setup50();
    tx.captainAdvance.findMany.mockResolvedValue([
      { id: 'adv-old', remainingAmount: new Prisma.Decimal(20) },
      { id: 'adv-new', remainingAmount: new Prisma.Decimal(50) },
    ]);
    tx.advanceRecovery.createMany.mockResolvedValue({ count: 1 });
    tx.wallet.findUnique.mockResolvedValue({ balance: new Prisma.Decimal(59.94) });

    await service.handleWebhook('sig', { data: webhookData({ amount: 53.61 }) });

    expect(tx.captainAdvance.findMany).toHaveBeenCalledWith(expect.objectContaining({
      orderBy: { createdAt: 'asc' },
    }));
    expect(tx.advanceRecovery.createMany.mock.calls[0][0].data[0]).toMatchObject({ advanceId: 'adv-old' });
    expect(tx.advanceRecovery.createMany.mock.calls[0][0].data[0].amount.toFixed(2)).toBe('20.00');
    expect(tx.advanceRecovery.createMany.mock.calls[1][0].data[0]).toMatchObject({ advanceId: 'adv-new' });
    expect(tx.advanceRecovery.createMany.mock.calls[1][0].data[0].amount.toFixed(2)).toBe('30.00');
    expect(tx.captainAdvance.update.mock.calls[0][0].data).toMatchObject({ status: 'RECOVERED' });
    expect(tx.captainAdvance.update.mock.calls[0][0].data.remainingAmount.toFixed(2)).toBe('0.00');
    expect(tx.captainAdvance.update.mock.calls[1][0].data).toMatchObject({ status: 'OPEN' });
    expect(tx.captainAdvance.update.mock.calls[1][0].data.remainingAmount.toFixed(2)).toBe('20.00');
    expect(tx.wallet.updateMany.mock.calls.map((c: any[]) => c[0].data.balance.decrement.toFixed(2))).toEqual(['20.00', '30.00']);
  });

  it('repays an advance equal to the credit and leaves the wallet net unchanged', async () => {
    setup50();
    tx.captainAdvance.findMany.mockResolvedValue([{ id: 'adv1', remainingAmount: new Prisma.Decimal(50) }]);
    tx.advanceRecovery.createMany.mockResolvedValue({ count: 1 });
    tx.wallet.findUnique.mockResolvedValue({ balance: new Prisma.Decimal(59.94) }); // 9.94 + 50 credit

    await service.handleWebhook('sig', { data: webhookData({ amount: 53.61 }) });

    expect(tx.wallet.update.mock.calls[0][0].data.balance.increment.toFixed(2)).toBe('50.00');
    expect(tx.wallet.updateMany.mock.calls[0][0].data.balance.decrement.toFixed(2)).toBe('50.00');
    expect(tx.captainAdvance.update.mock.calls[0][0].data.remainingAmount.toFixed(2)).toBe('0.00');
    expect(tx.captainAdvance.update.mock.calls[0][0].data.status).toBe('RECOVERED');
    expect(tx.advanceRecovery.createMany.mock.calls[0][0].data[0].amount.toFixed(2)).toBe('50.00');
  });

  it('credits creditAmount (not chargeAmount) on a grossed-up webhook', async () => {
    const grossed = {
      ...pendingTopUp, amount: 100, creditAmount: 100, chargeAmount: 102.56, feeAmount: 2.56,
    };
    kashier.verifyWebhook.mockReturnValue(true);
    prisma.topUp.findUnique.mockResolvedValue(grossed);
    kashier.getTransactionStatus.mockResolvedValue({ status: 'SUCCESS' });
    tx.topUp.updateMany.mockResolvedValue({ count: 1 });

    await service.handleWebhook('sig', { data: webhookData({ amount: 102.56 }) });

    const increment = tx.wallet.update.mock.calls[0][0].data.balance.increment;
    expect(increment.toFixed(2)).toBe('100.00');
    const ledger = tx.walletTransaction.create.mock.calls[0][0].data;
    expect(ledger.amount.toFixed(2)).toBe('100.00');
    expect(ledger.note).toMatch(/after fees/);
  });

  it('rejects a webhook carrying the credit amount instead of the charge', async () => {
    const grossed = {
      ...pendingTopUp, amount: 100, creditAmount: 100, chargeAmount: 102.56, feeAmount: 2.56,
    };
    kashier.verifyWebhook.mockReturnValue(true);
    prisma.topUp.findUnique.mockResolvedValue(grossed);

    await service.handleWebhook('sig', { data: webhookData({ amount: 100 }) });

    expect(prisma.topUp.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: expect.objectContaining({ status: 'FAILED' }),
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('ignores later fee-setting edits for an existing TopUp', async () => {
    // Admin raised the fee to 5% + 10 fixed AFTER this TopUp was created.
    prisma.pricingSettings.upsert.mockResolvedValue({ minTopUpAmount: 50, maxTopUpAmount: 10000, paymentFeePercent: 5, paymentFeeFixed: 10 });
    kashier.verifyWebhook.mockReturnValue(true);
    prisma.topUp.findUnique.mockResolvedValue({ ...pendingTopUp });
    kashier.getTransactionStatus.mockResolvedValue({ status: 'SUCCESS' });
    tx.topUp.updateMany.mockResolvedValue({ count: 1 });

    await service.handleWebhook('sig', { data: webhookData() });

    // Stored snapshot (2.5%/0 -> charge 200) still governs, not the new 5%/10.
    expect(tx.wallet.update).toHaveBeenCalledTimes(1);
  });

  it('lets exactly one of two concurrent deliveries win', async () => {
    validSetup();
    tx.topUp.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });

    await Promise.all([
      service.handleWebhook('sig', { data: webhookData() }),
      service.handleWebhook('sig', { data: webhookData() }),
    ]);

    expect(tx.wallet.update).toHaveBeenCalledTimes(1);
    expect(tx.walletTransaction.create).toHaveBeenCalledTimes(1);
  });

  it('surfaces a non-provider unique violation instead of swallowing it as duplicate', async () => {
    setup50();
    tx.captainAdvance.findMany.mockResolvedValue([{ id: 'adv1', remainingAmount: new Prisma.Decimal(20) }]);
    tx.advanceRecovery.createMany.mockResolvedValue({ count: 1 });
    tx.wallet.findUnique.mockResolvedValue({ balance: new Prisma.Decimal(59.94) });
    // TOP_UP insert succeeds; the recovery ledger insert hits the ledger unique index.
    tx.walletTransaction.create
      .mockResolvedValueOnce({ id: 'wt-topup' })
      .mockRejectedValueOnce(p2002(['topUpId']));
    const error = jest.fn();
    (service as any).logger = { log: jest.fn(), warn: jest.fn(), error };

    await expect(service.handleWebhook('sig', { data: webhookData({ amount: 53.61 }) }))
      .rejects.toMatchObject({ code: 'P2002' });

    expect(error).toHaveBeenCalledWith(
      expect.stringMatching(/credit-failed .*code=P2002 target=topUpId/),
    );
  });

  it('rolls the whole claim back when the recovery ledger write fails', async () => {
    // Stateful transaction double: restores its snapshot if the callback throws,
    // so the test proves claim + credit + recovery are one all-or-nothing unit.
    const state = {
      status: 'PENDING',
      balance: 9.94,
      ledger: [] as string[],
      recoveries: 0,
      advanceRemaining: 50,
      advanceStatus: 'OPEN',
    };
    const failingTx = {
      topUp: {
        updateMany: async () => {
          state.status = 'SUCCEEDED';
          return { count: 1 };
        },
      },
      wallet: {
        update: async ({ data }: any) => {
          state.balance += Number(data.balance.increment);
        },
        findUnique: async () => ({ balance: new Prisma.Decimal(state.balance) }),
        updateMany: async ({ data }: any) => {
          state.balance -= Number(data.balance.decrement);
          return { count: 1 };
        },
      },
      walletTransaction: {
        create: async ({ data }: any) => {
          if (data.type === 'ADVANCE_RECOVERY') throw p2002(['topUpId']);
          state.ledger.push(data.type);
          return { id: `wt-${state.ledger.length}` };
        },
      },
      captainAdvance: {
        findMany: async () => [{ id: 'adv1', remainingAmount: new Prisma.Decimal(state.advanceRemaining) }],
        update: async ({ data }: any) => {
          state.advanceRemaining = Number(data.remainingAmount);
          state.advanceStatus = data.status;
        },
      },
      advanceRecovery: {
        createMany: async () => {
          state.recoveries += 1;
          return { count: 1 };
        },
      },
    };
    prisma.$transaction.mockImplementationOnce(async (callback: any) => {
      const before = JSON.stringify(state);
      try {
        return await callback(failingTx);
      } catch (err) {
        Object.assign(state, JSON.parse(before));
        throw err;
      }
    });
    setup50();
    tx.captainAdvance.findMany.mockResolvedValue([{ id: 'adv1', remainingAmount: new Prisma.Decimal(50) }]);

    await expect(service.handleWebhook('sig', { data: webhookData({ amount: 53.61 }) }))
      .rejects.toMatchObject({ code: 'P2002' });

    expect(state).toEqual({
      status: 'PENDING',
      balance: 9.94,
      ledger: [],
      recoveries: 0,
      advanceRemaining: 50,
      advanceStatus: 'OPEN',
    });
  });

  it('fails top-ups on amount or currency mismatch without crediting', async () => {
    kashier.verifyWebhook.mockReturnValue(true);
    prisma.topUp.findUnique.mockResolvedValue({ ...pendingTopUp });

    // Minor-units style value against a major-units record must mismatch.
    await service.handleWebhook('sig', { data: webhookData({ amount: 20000 }) });
    expect(prisma.topUp.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: expect.objectContaining({ status: 'FAILED' }),
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();

    jest.clearAllMocks();
    prisma.topUp.findUnique.mockResolvedValue({ ...pendingTopUp });
    await service.handleWebhook('sig', { data: webhookData({ currency: 'USD' }) });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('credits 50 against "50.00" exactly once (major units)', async () => {
    kashier.verifyWebhook.mockReturnValue(true);
    prisma.topUp.findUnique.mockResolvedValue({ ...pendingTopUp, amount: 50, creditAmount: 50, chargeAmount: 50 });
    kashier.getTransactionStatus.mockResolvedValue({ status: 'SUCCESS' });
    tx.topUp.updateMany.mockResolvedValue({ count: 1 });

    await service.handleWebhook('sig', { data: webhookData({ amount: '50.00' }) });

    expect(tx.wallet.update).toHaveBeenCalledTimes(1);
    expect(tx.walletTransaction.create).toHaveBeenCalledTimes(1);
  });

  it('reprocesses a mismatch-FAILED top-up exactly once, then ignores resends', async () => {
    const mismatchFailed = { ...pendingTopUp, status: 'FAILED', failureReason: 'Amount or currency mismatch' };
    kashier.verifyWebhook.mockReturnValue(true);
    prisma.topUp.findUnique
      .mockResolvedValueOnce(mismatchFailed)
      .mockResolvedValueOnce({ ...mismatchFailed, status: 'SUCCEEDED' });
    kashier.getTransactionStatus.mockResolvedValue({ status: 'SUCCESS' });
    tx.topUp.updateMany.mockResolvedValue({ count: 1 });

    expect(await service.handleWebhook('sig', { data: webhookData() })).toEqual({ acknowledged: true });
    expect(tx.wallet.update).toHaveBeenCalledTimes(1);

    expect(await service.handleWebhook('sig', { data: webhookData() })).toEqual({ acknowledged: true });
    expect(tx.wallet.update).toHaveBeenCalledTimes(1);
  });

  it('never reprocesses a FAILED top-up with another reason', async () => {
    kashier.verifyWebhook.mockReturnValue(true);
    prisma.topUp.findUnique.mockResolvedValue({
      ...pendingTopUp, status: 'FAILED', failureReason: 'Kashier reported FAILURE',
    });

    expect(await service.handleWebhook('sig', { data: webhookData() })).toEqual({ acknowledged: true });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.topUp.update).not.toHaveBeenCalled();
  });

  it('logs outcomes without any key material', async () => {
    const logs: string[] = [];
    (service as any).logger = {
      log: jest.fn((m: string) => logs.push(m)),
      warn: jest.fn((m: string) => logs.push(m)),
      error: jest.fn((m: string) => logs.push(m)),
    };
    kashier.verifyWebhook.mockReturnValue(true);
    prisma.topUp.findUnique.mockResolvedValue({ ...pendingTopUp });
    kashier.getTransactionStatus.mockResolvedValue({ status: 'SUCCESS' });
    tx.topUp.updateMany.mockResolvedValue({ count: 1 });

    await service.handleWebhook('real-signature-hex', { data: webhookData() });
    kashier.verifyWebhook.mockReturnValue(false);
    await expect(service.handleWebhook('bogus-hex', { data: webhookData() })).rejects.toThrow();

    const blob = logs.join('\n');
    expect(logs.length).toBeGreaterThan(0);
    expect(blob).not.toMatch(/test-payment-api-key|test-secret|real-signature-hex|bogus-hex|TX-1/);
    expect(blob).toMatch(/topup_abc123/);
  });

  it('acks unknown references without any writes', async () => {
    kashier.verifyWebhook.mockReturnValue(true);
    prisma.topUp.findUnique.mockResolvedValue(null);

    expect(await service.handleWebhook('sig', { data: webhookData() })).toEqual({ acknowledged: true });
    expect(prisma.topUp.update).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('marks failed payments FAILED and keeps pending ones untouched', async () => {
    kashier.verifyWebhook.mockReturnValue(true);
    prisma.topUp.findUnique.mockResolvedValue({ ...pendingTopUp });

    await service.handleWebhook('sig', { data: webhookData({ status: 'FAILURE' }) });
    expect(prisma.topUp.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: expect.objectContaining({ status: 'FAILED' }),
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();

    jest.clearAllMocks();
    prisma.topUp.findUnique.mockResolvedValue({ ...pendingTopUp });
    await service.handleWebhook('sig', { data: webhookData({ status: 'PENDING' }) });
    expect(prisma.topUp.update).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('stays PENDING when the confirmation inquiry is unreachable', async () => {
    kashier.verifyWebhook.mockReturnValue(true);
    prisma.topUp.findUnique.mockResolvedValue({ ...pendingTopUp });
    kashier.getTransactionStatus.mockRejectedValue(new Error('timeout'));

    expect(await service.handleWebhook('sig', { data: webhookData() })).toEqual({ acknowledged: true });
    expect(prisma.topUp.update).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('enforces ownership on top-up reads', async () => {
    prisma.topUp.findUnique.mockResolvedValue({ ...pendingTopUp });

    await expect(service.getTopUp('stranger', 't1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.getTopUp('cap1', 't1')).resolves.toMatchObject({ id: 't1' });
  });

  it('exposes no redirect-crediting path and no key material', async () => {
    const proto = Object.getOwnPropertyNames(TopUpsService.prototype);
    expect(proto.some((name) => /redirect/i.test(name))).toBe(false);

    prisma.captainProfile.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    prisma.topUp.create.mockImplementation(async ({ data }: any) => ({ id: 't1', status: 'PENDING', ...data }));
    kashier.createSession.mockResolvedValue({ sessionId: 'sess-1', checkoutUrl: 'https://pay.test/sess-1' });

    const result = await service.createTopUp('cap1', 200);
    expect(Object.keys(result).sort()).toEqual([
      'chargeAmount', 'checkoutUrl', 'creditAmount', 'feeAmount', 'topUpId',
    ]);
  });

  it('uses the real signature path end to end', async () => {
    const real = new TopUpsService(
      prisma as unknown as PrismaService,
      new KashierClient({
        baseUrl: 'https://test-api.kashier.io',
        merchantId: 'MID-TEST',
        apiKey: TEST_API_KEY,
        secretKey: 'test-secret',
        redirectUrl: 'myapp://x',
      }),
      notifications as any,
    );
    const data = webhookData();
    const signature = signWebhook(data);

    prisma.topUp.findUnique.mockResolvedValue(null);
    await expect(real.handleWebhook(signature, { data })).resolves.toEqual({ acknowledged: true });

    await expect(real.handleWebhook('00', { data })).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('leaves the TopUp PENDING when the inquiry reports an intermediate status', async () => {
    kashier.verifyWebhook.mockReturnValue(true);
    prisma.topUp.findUnique.mockResolvedValue({ ...pendingTopUp });
    kashier.getTransactionStatus.mockResolvedValue({ status: 'PENDING' });

    expect(await service.handleWebhook('sig', { data: webhookData() })).toEqual({ acknowledged: true });
    expect(prisma.topUp.update).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  const reconRow = (overrides: Record<string, unknown> = {}) => ({
    id: 't1', userId: 'cap1', amount: 200, creditAmount: 200, chargeAmount: 200,
    feeAmount: 0, feePercent: 2.5, feeFixed: 0, currency: 'EGP', status: 'PENDING',
    providerOrderRef: 'topup_abc123', createdAt: new Date(Date.now() - 60_000), ...overrides,
  });
  const payTxn = (overrides: Record<string, unknown> = {}) => ({
    transactionId: 'TX-9', status: 'SUCCESS', amount: 200, currency: 'EGP', ...overrides,
  });

  it('reconciler credits a confirmed SUCCESS exactly once', async () => {
    prisma.topUp.findMany.mockResolvedValue([reconRow()]);
    kashier.getOrderByMerchantRef.mockResolvedValue({ found: true, payTransactions: [payTxn()] });
    tx.topUp.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.reconcilePendingBatch(new Date());

    expect(result).toEqual({ checked: 1, charged: 1 });
    expect(tx.wallet.update).toHaveBeenCalledTimes(1);
    const increment = tx.wallet.update.mock.calls[0][0].data.balance.increment;
    expect(increment.toFixed(2)).toBe('200.00');
  });

  it('webhook and reconciler racing still credit only once', async () => {
    kashier.verifyWebhook.mockReturnValue(true);
    prisma.topUp.findUnique.mockResolvedValue({ ...pendingTopUp });
    prisma.topUp.findMany.mockResolvedValue([reconRow()]);
    kashier.getTransactionStatus.mockResolvedValue({ status: 'SUCCESS' });
    kashier.getOrderByMerchantRef.mockResolvedValue({ found: true, payTransactions: [payTxn()] });
    tx.topUp.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });

    await service.handleWebhook('sig', { data: webhookData() });
    await service.reconcilePendingBatch(new Date());

    expect(tx.wallet.update).toHaveBeenCalledTimes(1);
    expect(tx.walletTransaction.create).toHaveBeenCalledTimes(1);
  });

  it('reconciler marks terminal FAILURE without crediting', async () => {
    prisma.topUp.findMany.mockResolvedValue([reconRow()]);
    kashier.getOrderByMerchantRef.mockResolvedValue({ found: true, payTransactions: [payTxn({ status: 'FAILURE' })] });

    const result = await service.reconcilePendingBatch(new Date());

    expect(result).toEqual({ checked: 1, charged: 0 });
    expect(prisma.topUp.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: expect.objectContaining({ status: 'FAILED' }),
    });
    expect(tx.wallet.update).not.toHaveBeenCalled();
  });

  it('reconciler recovers an unconfirmed-FAILED row once, then ignores it', async () => {
    const frozen = reconRow({ status: 'FAILED', failureReason: 'Transaction not confirmed successful' });
    prisma.topUp.findMany.mockResolvedValueOnce([frozen]).mockResolvedValueOnce([]);
    kashier.getOrderByMerchantRef.mockResolvedValue({ found: true, payTransactions: [payTxn()] });
    tx.topUp.updateMany.mockResolvedValue({ count: 1 });

    expect(await service.reconcilePendingBatch(new Date())).toEqual({ checked: 1, charged: 1 });
    expect(await service.reconcilePendingBatch(new Date())).toEqual({ checked: 0, charged: 0 });
    expect(tx.wallet.update).toHaveBeenCalledTimes(1);
  });

  it('reconciler never touches FAILED rows with other reasons', async () => {
    prisma.topUp.findMany.mockResolvedValue([]);

    await service.reconcilePendingBatch(new Date());

    const where = prisma.topUp.findMany.mock.calls[0][0].where;
    const failedBranch = where.OR.find((b: any) => b.status === 'FAILED');
    expect(failedBranch.failureReason).toBe('Transaction not confirmed successful');
  });

  it('reconciler rejects mismatched amounts without crediting', async () => {
    prisma.topUp.findMany.mockResolvedValue([reconRow()]);
    kashier.getOrderByMerchantRef.mockResolvedValue({ found: true, payTransactions: [payTxn({ amount: 999 })] });

    const result = await service.reconcilePendingBatch(new Date());

    expect(result).toEqual({ checked: 1, charged: 0 });
    expect(tx.wallet.update).not.toHaveBeenCalled();
  });

  it('reconciler re-verifies EXPIRED rows with Kashier for up to 7 days', async () => {
    const expired = reconRow({ status: 'EXPIRED' });
    prisma.topUp.findMany.mockResolvedValue([expired]);
    kashier.getOrderByMerchantRef.mockResolvedValue({ found: true, payTransactions: [payTxn()] });
    tx.topUp.updateMany.mockResolvedValue({ count: 1 });

    expect(await service.reconcilePendingBatch(new Date())).toEqual({ checked: 1, charged: 1 });
    expect(kashier.getOrderByMerchantRef).toHaveBeenCalledWith('topup_abc123');
    expect(tx.wallet.update).toHaveBeenCalledTimes(1);
  });

  it('reconciler never credits an EXPIRED row without a confirmed SUCCESS pay', async () => {
    prisma.topUp.findMany.mockResolvedValue([reconRow({ status: 'EXPIRED' })]);
    kashier.getOrderByMerchantRef.mockResolvedValue({ found: true, payTransactions: [payTxn({ status: 'PENDING' })] });

    expect(await service.reconcilePendingBatch(new Date())).toEqual({ checked: 1, charged: 0 });
    expect(tx.wallet.update).not.toHaveBeenCalled();
  });

  it('reconciler selects the documented age window with a bounded batch', async () => {
    prisma.topUp.findMany.mockResolvedValue([]);
    const now = new Date('2026-10-10T12:00:00Z');

    await service.reconcilePendingBatch(now);

    const where = prisma.topUp.findMany.mock.calls[0][0].where;
    const pending = where.OR.find((b: any) => b.status === 'PENDING');
    expect(new Date(pending.createdAt.gt).getTime()).toBe(now.getTime() - 60 * 60_000);
    expect(new Date(pending.createdAt.lt).getTime()).toBe(now.getTime() - 30_000);
    const expired = where.OR.find((b: any) => b.status === 'EXPIRED');
    expect(new Date(expired.createdAt.gt).getTime()).toBe(now.getTime() - 7 * 24 * 60 * 60_000);
    const failed = where.OR.find((b: any) => b.status === 'FAILED');
    expect(new Date(failed.createdAt.gt).getTime()).toBe(now.getTime() - 7 * 24 * 60 * 60_000);
    expect(prisma.topUp.findMany.mock.calls[0][0].take).toBe(100);
    // Stale PENDING rows are expired first, so they stay in the 7-day sweep.
    expect(prisma.topUp.updateMany).toHaveBeenCalledWith({
      where: { status: 'PENDING', createdAt: { lt: new Date(now.getTime() - 60 * 60_000) } },
      data: { status: 'EXPIRED', failureReason: 'Session expired' },
    });
  });

  it('never lets a backlog of EXPIRED rows starve a live PENDING row', async () => {
    const expired = Array.from({ length: 20 }, (_, i) =>
      reconRow({ id: `e${i}`, status: 'EXPIRED', providerOrderRef: `topup_exp_${i}` }),
    );
    const pending = reconRow({ id: 'p1', status: 'PENDING', providerOrderRef: 'topup_pending' });
    prisma.topUp.findMany.mockResolvedValue([...expired, pending]);
    kashier.getOrderByMerchantRef.mockImplementation(async (ref: string) =>
      ref === 'topup_pending'
        ? { found: true, payTransactions: [payTxn()] }
        : { found: true, payTransactions: [payTxn({ status: 'PENDING' })] },
    );
    tx.topUp.updateMany.mockResolvedValue({ count: 1 });

    expect(await service.reconcilePendingBatch(new Date())).toEqual({ checked: 20, charged: 1 });
    expect(kashier.getOrderByMerchantRef.mock.calls[0][0]).toBe('topup_pending');
  });

  it('admin reconcile charges an eligible pending top-up through claimAndCredit', async () => {
    prisma.topUp.findUnique
      .mockResolvedValueOnce(reconRow())
      .mockResolvedValueOnce({ ...reconRow(), status: 'SUCCEEDED' });
    kashier.getOrderByMerchantRef.mockResolvedValue({ found: true, payTransactions: [payTxn()] });
    tx.topUp.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.reconcileTopUpByAdmin('t1', 'admin1');

    expect(result.result).toBe('charged');
    expect(tx.wallet.update).toHaveBeenCalledTimes(1);
    expect(tx.walletTransaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ topUpId: 't1', type: 'TOP_UP' }),
    });
  });

  it('admin reconcile returns duplicate when claim already won', async () => {
    prisma.topUp.findUnique
      .mockResolvedValueOnce(reconRow())
      .mockResolvedValueOnce({ ...reconRow(), status: 'SUCCEEDED' });
    kashier.getOrderByMerchantRef.mockResolvedValue({ found: true, payTransactions: [payTxn()] });
    tx.topUp.updateMany.mockResolvedValue({ count: 0 });

    const result = await service.reconcileTopUpByAdmin('t1', 'admin1');

    expect(result.result).toBe('duplicate');
    expect(tx.wallet.update).not.toHaveBeenCalled();
  });

  it('admin reconcile twice credits once and then reports not-eligible', async () => {
    const pending = reconRow();
    const succeeded = { ...pending, status: 'SUCCEEDED' };
    prisma.topUp.findUnique
      .mockResolvedValueOnce(pending)
      .mockResolvedValueOnce(succeeded) // read-back after first reconcile
      .mockResolvedValueOnce(succeeded) // second reconcile lookup
      .mockResolvedValueOnce(succeeded); // second read-back
    kashier.getOrderByMerchantRef.mockResolvedValue({ found: true, payTransactions: [payTxn()] });
    tx.topUp.updateMany.mockResolvedValueOnce({ count: 1 });

    expect((await service.reconcileTopUpByAdmin('t1', 'admin1')).result).toBe('charged');
    expect((await service.reconcileTopUpByAdmin('t1', 'admin1')).result).toBe('not-eligible');

    expect(tx.wallet.update).toHaveBeenCalledTimes(1);
    expect(tx.walletTransaction.create).toHaveBeenCalledTimes(1);
    expect(kashier.getOrderByMerchantRef).toHaveBeenCalledTimes(1);
  });

  it('admin reconcile returns not-eligible for already succeeded/non-reprocessable rows', async () => {
    prisma.topUp.findUnique.mockResolvedValueOnce({ ...reconRow(), status: 'SUCCEEDED' });

    const result = await service.reconcileTopUpByAdmin('t1', 'admin1');

    expect(result.result).toBe('not-eligible');
    expect(kashier.getOrderByMerchantRef).not.toHaveBeenCalled();
  });

  it('admin reconcile returns pending when Kashier has no successful pay transaction', async () => {
    prisma.topUp.findUnique
      .mockResolvedValueOnce(reconRow())
      .mockResolvedValueOnce(reconRow());
    kashier.getOrderByMerchantRef.mockResolvedValue({ found: true, payTransactions: [payTxn({ status: 'PENDING' })] });

    const result = await service.reconcileTopUpByAdmin('t1', 'admin1');

    expect(result.result).toBe('pending');
    expect(tx.wallet.update).not.toHaveBeenCalled();
  });
});
