import { Prisma } from '@prisma/client';
import {
  WelcomeOfferService,
  WELCOME_BONUS_NOTE,
} from './welcome-offer.service';

const decimal = (value: number | string) => new Prisma.Decimal(value);

function duplicateError() {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
  });
}

/**
 * In-memory Prisma stand-in.
 *
 * `$transaction` runs its callback under a mutex and snapshots the state, so a
 * rejected transaction restores the counter exactly like Postgres would. That
 * lets the tests exercise the real guarded `updateMany` claim and the unique
 * captainId constraint without a database.
 */
function createFakePrisma() {
  const state = {
    settings: {
      id: 'default',
      enabled: false,
      captainLimit: 50,
      bonusAmount: decimal(100),
      promoCommissionPercent: decimal(5),
      durationDays: 30,
      grantedCount: 0,
      activatedAt: null as Date | null,
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    },
    grants: [] as any[],
    wallets: new Map<string, Prisma.Decimal>(),
    transactions: [] as any[],
    users: new Map<string, any>(),
    failGrantCreateWithP2002: false,
  };

  let queue: Promise<unknown> = Promise.resolve();

  const cloneState = () => ({
    settings: { ...state.settings },
    grants: [...state.grants],
    wallets: new Map(state.wallets),
    transactions: [...state.transactions],
  });

  const restore = (snapshot: ReturnType<typeof cloneState>) => {
    state.settings = snapshot.settings;
    state.grants = snapshot.grants;
    state.wallets = snapshot.wallets;
    state.transactions = snapshot.transactions;
  };

  const client = {
    welcomeOfferSettings: {
      upsert: async () => ({ ...state.settings }),
      update: async ({ data }: any) => {
        Object.assign(state.settings, data);
        state.settings.updatedAt = new Date();
        return { ...state.settings };
      },
      updateMany: async ({ where, data }: any) => {
        if (where.id !== undefined && where.id !== state.settings.id) return { count: 0 };
        if (where.enabled !== undefined && where.enabled !== state.settings.enabled) return { count: 0 };
        if (
          where.grantedCount?.lt !== undefined &&
          state.settings.grantedCount >= where.grantedCount.lt
        ) {
          return { count: 0 };
        }
        if (data.grantedCount?.increment) {
          state.settings.grantedCount += data.grantedCount.increment;
        }
        return { count: 1 };
      },
    },
    welcomeBonusGrant: {
      findUnique: async ({ where }: any) =>
        state.grants.find((grant) => grant.captainId === where.captainId) ?? null,
      create: async ({ data }: any) => {
        if (state.failGrantCreateWithP2002) throw duplicateError();
        if (state.grants.some((grant) => grant.captainId === data.captainId)) {
          throw duplicateError();
        }
        const grant = { id: `grant-${state.grants.length + 1}`, ...data };
        state.grants.push(grant);
        return grant;
      },
      count: async () => state.grants.length,
      aggregate: async () => ({
        _sum: {
          bonusAmount: state.grants.reduce(
            (total, grant) => total.plus(grant.bonusAmount),
            decimal(0),
          ),
        },
      }),
      findMany: async ({ where }: any = {}) =>
        state.grants
          .filter((grant) =>
            where?.promoEndsAt?.gte ? grant.promoEndsAt >= where.promoEndsAt.gte : true,
          )
          .map((grant) => ({
            ...grant,
            captain: state.users.get(grant.captainId) ?? null,
          })),
    },
    wallet: {
      upsert: async ({ where, create, update }: any) => {
        const current = state.wallets.get(where.userId);
        if (!current) {
          const balance = decimal(create.balance);
          state.wallets.set(where.userId, balance);
          return { userId: where.userId, balance };
        }
        if (update.balance?.increment !== undefined) {
          state.wallets.set(where.userId, current.plus(update.balance.increment));
        }
        return { userId: where.userId, balance: state.wallets.get(where.userId) };
      },
    },
    walletTransaction: {
      create: async ({ data }: any) => {
        state.transactions.push(data);
        return data;
      },
    },
    user: {
      findUnique: async ({ where }: any) => state.users.get(where.id) ?? null,
    },
    $transaction: async (callback: any) => {
      const run = queue.then(async () => {
        const snapshot = cloneState();
        try {
          return await callback(client);
        } catch (error) {
          restore(snapshot);
          throw error;
        }
      });
      queue = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    },
  };

  return { client, state };
}

describe('WelcomeOfferService', () => {
  const notifications = { create: jest.fn().mockResolvedValue({ id: 'n1' }) };
  const fcm = { notifyUser: jest.fn().mockResolvedValue(undefined) };
  const now = new Date('2026-12-13T10:00:00Z');

  const setup = () => {
    const fake = createFakePrisma();
    const service = new WelcomeOfferService(
      fake.client as any,
      notifications as any,
      fcm as any,
    );
    return { fake, service };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(now);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('grants the bonus once, credits the wallet and writes a WELCOME_BONUS ledger row', async () => {
    const { fake, service } = setup();
    fake.state.settings.enabled = true;

    const outcome = await service.ensureGrant('cap1', null, now);

    expect(outcome).toMatchObject({ granted: true, reason: 'granted' });
    expect(fake.state.grants).toHaveLength(1);
    expect(fake.state.settings.grantedCount).toBe(1);
    expect(fake.state.wallets.get('cap1')?.toString()).toBe('100');
    expect(fake.state.transactions).toHaveLength(1);
    expect(fake.state.transactions[0]).toMatchObject({
      userId: 'cap1',
      type: 'WELCOME_BONUS',
      note: WELCOME_BONUS_NOTE,
    });
    expect(fake.state.transactions[0].amount.toString()).toBe('100');
    expect(notifications.create).toHaveBeenCalledTimes(1);
    expect(fcm.notifyUser).toHaveBeenCalledTimes(1);
  });

  it('snapshots the offer values and the promo end date at grant time', async () => {
    const { fake, service } = setup();
    fake.state.settings.enabled = true;
    fake.state.settings.promoCommissionPercent = decimal(5);
    fake.state.settings.durationDays = 30;

    await service.ensureGrant('cap1', null, now);
    const grant = fake.state.grants[0];

    expect(grant.bonusAmount.toString()).toBe('100');
    expect(grant.promoCommissionPercent.toString()).toBe('5');
    expect(grant.promoEndsAt.getTime()).toBe(now.getTime() + 30 * 24 * 60 * 60 * 1000);

    await service.updateSettings({
      bonusAmount: 500,
      promoCommissionPercent: 7,
      durationDays: 60,
    });

    expect(fake.state.grants[0].bonusAmount.toString()).toBe('100');
    expect(fake.state.grants[0].promoCommissionPercent.toString()).toBe('5');
    expect(fake.state.grants[0].promoEndsAt.getTime()).toBe(
      now.getTime() + 30 * 24 * 60 * 60 * 1000,
    );
  });

  it('does nothing while the offer is disabled', async () => {
    const { fake, service } = setup();
    fake.state.settings.enabled = false;

    const outcome = await service.ensureGrant('cap1', null, now);

    expect(outcome).toEqual({ granted: false, reason: 'disabled' });
    expect(fake.state.grants).toHaveLength(0);
    expect(fake.state.wallets.size).toBe(0);
    expect(fake.state.transactions).toHaveLength(0);
  });

  it('never grants more captains than the configured limit', async () => {
    const { fake, service } = setup();
    fake.state.settings.enabled = true;
    fake.state.settings.captainLimit = 1;
    fake.state.settings.grantedCount = 1;

    const outcome = await service.ensureGrant('cap2', null, now);

    expect(outcome).toEqual({ granted: false, reason: 'limit_reached' });
    expect(fake.state.grants).toHaveLength(0);
    expect(fake.state.settings.grantedCount).toBe(1);
    expect(fake.state.wallets.size).toBe(0);
  });

  it('is idempotent for a captain who already has a grant', async () => {
    const { fake, service } = setup();
    fake.state.settings.enabled = true;

    const first = await service.ensureGrant('cap1', null, now);
    const second = await service.ensureGrant('cap1', null, now);

    expect(first).toMatchObject({ granted: true });
    expect(second).toMatchObject({ granted: false, reason: 'already_granted' });
    expect(fake.state.grants).toHaveLength(1);
    expect(fake.state.settings.grantedCount).toBe(1);
    expect(fake.state.wallets.get('cap1')?.toString()).toBe('100');
    expect(fake.state.transactions).toHaveLength(1);
  });

  it('keeps one captain and one bonus under concurrent grants for the same captain', async () => {
    const { fake, service } = setup();
    fake.state.settings.enabled = true;

    const outcomes = await Promise.all([
      service.ensureGrant('cap1', null, now),
      service.ensureGrant('cap1', null, now),
    ]);

    expect(outcomes.filter((outcome) => outcome.granted)).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.reason === 'already_granted')).toHaveLength(1);
    expect(fake.state.grants).toHaveLength(1);
    expect(fake.state.settings.grantedCount).toBe(1);
    expect(fake.state.wallets.get('cap1')?.toString()).toBe('100');
    expect(fake.state.transactions).toHaveLength(1);
  });

  it('never exceeds the limit when different captains are granted concurrently', async () => {
    const { fake, service } = setup();
    fake.state.settings.enabled = true;
    fake.state.settings.captainLimit = 1;

    const outcomes = await Promise.all([
      service.ensureGrant('cap1', null, now),
      service.ensureGrant('cap2', null, now),
    ]);

    expect(outcomes.filter((outcome) => outcome.granted)).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.reason === 'limit_reached')).toHaveLength(1);
    expect(fake.state.grants).toHaveLength(1);
    expect(fake.state.settings.grantedCount).toBe(1);
    expect(fake.state.wallets.size).toBe(1);
    expect(fake.state.transactions).toHaveLength(1);
  });

  it('rolls the counter back when the unique captain constraint rejects the grant', async () => {
    const { fake, service } = setup();
    fake.state.settings.enabled = true;
    fake.state.settings.grantedCount = 5;
    fake.state.users.set('cap1', { id: 'cap1', name: 'Existing', email: 'e@x.com' });
    fake.state.failGrantCreateWithP2002 = true;

    const outcome = await service.ensureGrant('cap1', null, now);

    expect(outcome).toMatchObject({ granted: false, reason: 'already_granted' });
    expect(fake.state.settings.grantedCount).toBe(5);
    expect(fake.state.grants).toHaveLength(0);
    expect(fake.state.wallets.size).toBe(0);
    expect(fake.state.transactions).toHaveLength(0);
  });

  describe('manual grants', () => {
    const seedCaptain = (fake: ReturnType<typeof createFakePrisma>, id: string, status: string) => {
      fake.state.users.set(id, {
        id,
        role: 'CAPTAIN',
        name: `Captain ${id}`,
        email: `${id}@example.com`,
        captain: { status },
      });
    };

    it('grants to an active captain and is safe to replay', async () => {
      const { fake, service } = setup();
      fake.state.settings.enabled = true;
      seedCaptain(fake, 'cap1', 'ACTIVE');

      const first = await service.grantToCaptain('cap1', 'admin1');
      const second = await service.grantToCaptain('cap1', 'admin1');

      expect(first).toMatchObject({ granted: true });
      expect(second).toMatchObject({ granted: false, reason: 'already_granted' });
      expect(fake.state.grants[0].grantedByAdminId).toBe('admin1');
      expect(fake.state.grants).toHaveLength(1);
    });

    it('refuses captains that are not ACTIVE', async () => {
      const { fake, service } = setup();
      fake.state.settings.enabled = true;
      seedCaptain(fake, 'cap1', 'PENDING');

      await expect(service.grantToCaptain('cap1', 'admin1')).rejects.toMatchObject({
        status: 422,
      });
      expect(fake.state.grants).toHaveLength(0);
    });

    it('refuses unknown captains', async () => {
      const { fake, service } = setup();
      fake.state.settings.enabled = true;

      await expect(service.grantToCaptain('missing', 'admin1')).rejects.toMatchObject({
        status: 404,
      });
    });

    it('respects the remaining limit', async () => {
      const { fake, service } = setup();
      fake.state.settings.enabled = true;
      fake.state.settings.captainLimit = 1;
      fake.state.settings.grantedCount = 1;
      seedCaptain(fake, 'cap1', 'ACTIVE');

      const outcome = await service.grantToCaptain('cap1', 'admin1');

      expect(outcome).toEqual({ granted: false, reason: 'limit_reached' });
      expect(fake.state.wallets.size).toBe(0);
    });
  });

  it('builds the admin overview from actual grants', async () => {
    const { fake, service } = setup();
    fake.state.settings.enabled = true;
    fake.state.users.set('cap1', { id: 'cap1', name: 'Active One', email: 'a@x.com' });
    fake.state.users.set('cap2', { id: 'cap2', name: 'Expired One', email: 'b@x.com' });
    fake.state.grants.push(
      {
        id: 'g1',
        captainId: 'cap1',
        bonusAmount: decimal(100),
        promoCommissionPercent: decimal(5),
        grantedAt: now,
        promoEndsAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
        grantedByAdminId: null,
      },
      {
        id: 'g2',
        captainId: 'cap2',
        bonusAmount: decimal(100),
        promoCommissionPercent: decimal(5),
        grantedAt: new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000),
        promoEndsAt: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000),
        grantedByAdminId: 'admin1',
      },
    );
    fake.state.settings.grantedCount = 2;

    const overview = await service.overview();

    expect(overview.stats).toMatchObject({
      grantedCount: 2,
      captainLimit: 50,
      remaining: 48,
      totalBonusAmount: 200,
      activePromoCount: 1,
    });
    expect(overview.promoCaptains).toHaveLength(1);
    expect(overview.promoCaptains[0].captain?.name).toBe('Active One');
  });
});
