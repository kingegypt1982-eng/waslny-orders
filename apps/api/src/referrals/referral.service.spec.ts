import { CaptainStatus, Prisma } from '@prisma/client';
import { ReferralService } from './referral.service';

type Row = Record<string, any>;

function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, value]) => {
    if (key === '_count' || key === '_sum') return true;
    const current = row[key];
    if (value && typeof value === 'object' && !(value instanceof Date) && !(value instanceof Prisma.Decimal)) {
      if ('in' in value) return (value.in as unknown[]).includes(current);
      if ('lt' in value) return current < value.lt;
      if ('gte' in value) return current >= value.gte;
    }
    return current === value;
  });
}

function uniqueViolation(fields: string[]): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
    meta: { target: fields },
  });
}

function createFakeDb() {
  const state = {
    settings: null as Row | null,
    referrals: [] as Row[],
    rewards: [] as Row[],
    profiles: new Map<string, Row>(),
    users: new Map<string, Row>(),
    wallets: new Map<string, number>(),
    transactions: [] as Row[],
  };
  let seq = 0;
  const nextId = (prefix: string) => `${prefix}${++seq}`;

  const prisma = {
    referralSettings: {
      findUnique: async () => state.settings,
      upsert: async () => {
        if (!state.settings) {
          state.settings = {
            id: 'default',
            enabled: false,
            rewardAmount: new Prisma.Decimal(50),
            referralsPerReward: 10,
            qualifyingTrips: 3,
            maxRewardsPerCaptain: 5,
            activatedAt: null,
            updatedAt: new Date(),
          };
        }
        return state.settings;
      },
      update: async ({ data }: any) => {
        Object.assign(state.settings!, data);
        return state.settings;
      },
    },
    captainProfile: {
      findUnique: async ({ where }: any) => state.profiles.get(where.userId) ?? null,
      update: async ({ where, data }: any) => {
        const profile = state.profiles.get(where.userId);
        if (!profile) throw new Error('profile not found');
        for (const [key, value] of Object.entries(data)) {
          if (value && typeof value === 'object' && 'increment' in (value as any)) {
            profile[key] = (profile[key] ?? 0) + (value as any).increment;
          } else {
            profile[key] = value;
          }
        }
        return profile;
      },
      updateMany: async ({ where, data }: any) => {
        const profile = state.profiles.get(where.userId);
        if (!profile) return { count: 0 };
        if ('referralCode' in where && (profile.referralCode ?? null) !== where.referralCode) {
          return { count: 0 };
        }
        if (where.referralRewardsPaid && 'lt' in where.referralRewardsPaid) {
          if ((profile.referralRewardsPaid ?? 0) >= where.referralRewardsPaid.lt) return { count: 0 };
        }
        for (const [key, value] of Object.entries(data)) {
          if (value && typeof value === 'object' && 'increment' in (value as any)) {
            profile[key] = (profile[key] ?? 0) + (value as any).increment;
          } else {
            profile[key] = value;
          }
        }
        return { count: 1 };
      },
    },
    captainReferral: {
      create: async ({ data }: any) => {
        const row = {
          id: nextId('ref'),
          status: 'PENDING',
          createdAt: new Date(),
          qualifiedAt: null,
          voidedAt: null,
          voidReason: null,
          ...data,
        };
        state.referrals.push(row);
        return row;
      },
      findUnique: async ({ where }: any) => {
        const row = state.referrals.find((item) => item.referredCaptainId === where.referredCaptainId);
        if (!row) return null;
        return {
          ...row,
          referrer: state.users.get(row.referrerId) ?? null,
          referredCaptain: state.users.get(row.referredCaptainId) ?? null,
        };
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (const row of state.referrals) {
          if (!matches(row, where)) continue;
          Object.assign(row, data);
          count += 1;
        }
        return { count };
      },
      count: async ({ where }: any = {}) => state.referrals.filter((row) => matches(row, where)).length,
      findMany: async ({ where }: any = {}) =>
        state.referrals
          .filter((row) => matches(row, where))
          .map((row) => ({
            ...row,
            referrer: state.users.get(row.referrerId) ?? null,
            referredCaptain: state.users.get(row.referredCaptainId) ?? null,
          })),
    },
    captainReferralReward: {
      create: async ({ data }: any) => {
        const row = {
          id: nextId('reward'),
          createdAt: new Date(),
          paidAt: null,
          walletTransactionId: null,
          ...data,
        };
        state.rewards.push(row);
        return row;
      },
      createMany: async ({ data, skipDuplicates }: any) => {
        let count = 0;
        for (const item of data) {
          const duplicate = state.rewards.some(
            (reward) =>
              reward.referrerId === item.referrerId && reward.batchNumber === item.batchNumber,
          );
          if (duplicate) {
            if (skipDuplicates) continue;
            throw uniqueViolation(['referrerId', 'batchNumber']);
          }
          state.rewards.push({
            id: nextId('reward'),
            createdAt: new Date(),
            paidAt: null,
            walletTransactionId: null,
            ...item,
          });
          count += 1;
        }
        return { count };
      },
      findMany: async ({ where, take }: any = {}) => {
        const relation = where?.referrer;
        const base: Row = { ...(where ?? {}) };
        delete base.referrer;
        const rows = state.rewards
          .filter((row) => {
            if (!matches(row, base)) return false;
            if (!relation) return true;
            const user = state.users.get(row.referrerId);
            if (!user) return false;
            if (relation.suspendedAt === null && user.suspendedAt != null) return false;
            if (relation.captain?.status && user.captain?.status !== relation.captain.status) {
              return false;
            }
            return true;
          })
          .sort((a, b) => Number(a.createdAt) - Number(b.createdAt));
        return typeof take === 'number' ? rows.slice(0, take) : rows;
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (const row of state.rewards) {
          if (!matches(row, where)) continue;
          Object.assign(row, data);
          count += 1;
        }
        return { count };
      },
      count: async ({ where }: any = {}) => state.rewards.filter((row) => matches(row, where)).length,
      aggregate: async ({ where }: any = {}) => ({
        _sum: {
          amount: state.rewards
            .filter((row) => matches(row, where))
            .reduce((sum, row) => sum + Number(row.amount), 0),
        },
      }),
    },
    user: {
      findUnique: async ({ where }: any) => state.users.get(where.id) ?? null,
      findMany: async ({ where }: any = {}) =>
        ((where?.id?.in as string[] | undefined) ?? [])
          .map((id) => state.users.get(id))
          .filter(Boolean),
    },
    wallet: {
      upsert: async ({ where, create, update }: any) => {
        const current = state.wallets.get(where.userId);
        if (current === undefined) {
          state.wallets.set(where.userId, Number(create?.balance ?? 0));
        } else {
          state.wallets.set(where.userId, current + Number(update?.balance?.increment ?? 0));
        }
        return {};
      },
    },
    walletTransaction: {
      create: async ({ data }: any) => {
        const row = { id: nextId('tx'), ...data };
        state.transactions.push(row);
        return row;
      },
    },
  };

  return { prisma, state };
}

function addCaptain(
  state: ReturnType<typeof createFakeDb>['state'],
  id: string,
  options: {
    phone?: string;
    status?: string;
    suspendedAt?: Date | null;
    nationalIdHash?: string | null;
    referralCode?: string | null;
  } = {},
) {
  state.users.set(id, {
    id,
    name: id,
    email: `${id}@example.com`,
    phone: options.phone ?? `0100000${String(state.users.size).padStart(4, '0')}`,
    suspendedAt: options.suspendedAt ?? null,
    captain: {
      status: options.status ?? CaptainStatus.ACTIVE,
      nationalIdHash: options.nationalIdHash ?? null,
    },
  });
  state.profiles.set(id, {
    userId: id,
    referralCode: options.referralCode ?? null,
    referralRewardsPaid: 0,
  });
}

function addReferral(
  state: ReturnType<typeof createFakeDb>['state'],
  referrerId: string,
  referredCaptainId: string,
  status = 'PENDING',
) {
  state.referrals.push({
    id: `ref-${referredCaptainId}`,
    referrerId,
    referredCaptainId,
    referralCode: 'WSLABCDEF',
    status,
    createdAt: new Date(),
    qualifiedAt: null,
    voidedAt: null,
    voidReason: null,
  });
}

function settings(overrides: Row = {}): Row {
  return {
    id: 'default',
    enabled: true,
    rewardAmount: new Prisma.Decimal(50),
    referralsPerReward: 10,
    qualifyingTrips: 3,
    maxRewardsPerCaptain: 5,
    activatedAt: null,
    updatedAt: new Date(),
    ...overrides,
  };
}

/** Adds `count` pending referrals and qualifies them in order. */
async function qualifyInvitees(
  prisma: any,
  state: ReturnType<typeof createFakeDb>['state'],
  service: ReferralService,
  count: number,
  trips = 3,
) {
  const names: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const invitee = `invitee-${i}`;
    names.push(invitee);
    addCaptain(state, invitee);
    addReferral(state, 'referrer', invitee);
  }
  for (const invitee of names) {
    await service.qualify(prisma, { referredCaptainId: invitee, totalTrips: trips });
  }
  return names;
}

describe('ReferralService.qualify', () => {
  it('keeps a referral pending below the qualifying trip count', async () => {
    const { prisma, state } = createFakeDb();
    state.settings = settings();
    const service = new ReferralService(prisma as any);
    addCaptain(state, 'referrer', { referralCode: 'WSLABCDEF' });
    addCaptain(state, 'invitee');
    addReferral(state, 'referrer', 'invitee');

    const outcome = await service.qualify(prisma as any, {
      referredCaptainId: 'invitee',
      totalTrips: 2,
    });

    expect(outcome.status).toBe('pending');
    expect(state.referrals[0].status).toBe('PENDING');
    expect(state.rewards).toHaveLength(0);
  });

  it('creates no reward for nine qualified referrals and one batch at ten', async () => {
    const { prisma, state } = createFakeDb();
    state.settings = settings();
    const service = new ReferralService(prisma as any);
    addCaptain(state, 'referrer', { referralCode: 'WSLABCDEF' });

    await qualifyInvitees(prisma, state, service, 9);
    expect(state.referrals.every((row) => row.status === 'QUALIFIED')).toBe(true);
    expect(state.rewards).toHaveLength(0);
    expect(state.wallets.get('referrer')).toBeUndefined();

    addCaptain(state, 'invitee-9');
    addReferral(state, 'referrer', 'invitee-9');
    const outcome = await service.qualify(prisma as any, {
      referredCaptainId: 'invitee-9',
      totalTrips: 3,
    });

    expect(outcome.status).toBe('paid');
    expect(state.rewards).toHaveLength(1);
    expect(state.rewards[0]).toMatchObject({
      status: 'PAID',
      referrerId: 'referrer',
      batchNumber: 1,
      referralsPerReward: 10,
    });
    expect(Number(state.rewards[0].amount)).toBe(50);
    expect(state.wallets.get('referrer')).toBe(50);
    expect(state.transactions).toHaveLength(1);
    expect(state.transactions[0]).toMatchObject({ type: 'REFERRAL_BONUS' });
    expect(Number(state.transactions[0].amount)).toBe(50);
    expect(state.profiles.get('referrer')?.referralRewardsPaid).toBe(1);
  });

  it('creates two batches at twenty qualified referrals', async () => {
    const { prisma, state } = createFakeDb();
    state.settings = settings();
    const service = new ReferralService(prisma as any);
    addCaptain(state, 'referrer');

    await qualifyInvitees(prisma, state, service, 20);

    expect(state.rewards).toHaveLength(2);
    expect(state.rewards.map((row) => row.batchNumber)).toEqual([1, 2]);
    expect(state.rewards.every((row) => row.status === 'PAID')).toBe(true);
    expect(state.wallets.get('referrer')).toBe(100);
    expect(state.transactions).toHaveLength(2);
    expect(state.profiles.get('referrer')?.referralRewardsPaid).toBe(2);
  });

  it('stops at five paid batches and never creates a sixth', async () => {
    const { prisma, state } = createFakeDb();
    state.settings = settings({ maxRewardsPerCaptain: 5 });
    const service = new ReferralService(prisma as any);
    addCaptain(state, 'referrer');

    await qualifyInvitees(prisma, state, service, 60);

    expect(state.rewards).toHaveLength(5);
    expect(state.rewards.every((row) => row.status === 'PAID')).toBe(true);
    expect(state.rewards.map((row) => row.batchNumber)).toEqual([1, 2, 3, 4, 5]);
    expect(state.wallets.get('referrer')).toBe(250);
    expect(state.transactions).toHaveLength(5);
    expect(state.profiles.get('referrer')?.referralRewardsPaid).toBe(5);
    expect(state.referrals.filter((row) => row.status === 'QUALIFIED')).toHaveLength(60);
  });

  it('pays every batch when maxRewardsPerCaptain is null', async () => {
    const { prisma, state } = createFakeDb();
    state.settings = settings({ maxRewardsPerCaptain: null });
    const service = new ReferralService(prisma as any);
    addCaptain(state, 'referrer');

    await qualifyInvitees(prisma, state, service, 70);

    expect(state.rewards).toHaveLength(7);
    expect(state.wallets.get('referrer')).toBe(350);
    expect(state.profiles.get('referrer')?.referralRewardsPaid).toBe(7);
  });

  it('defers the batch while disabled and pays it on the next calculation after enabling', async () => {
    const { prisma, state } = createFakeDb();
    state.settings = settings({ enabled: false });
    const service = new ReferralService(prisma as any);
    addCaptain(state, 'referrer');

    const names = await qualifyInvitees(prisma, state, service, 10);

    expect(state.referrals[9].status).toBe('QUALIFIED');
    expect(state.rewards).toHaveLength(1);
    expect(state.rewards[0].status).toBe('PENDING');
    expect(state.wallets.get('referrer')).toBeUndefined();

    state.settings!.enabled = true;
    const enabled = await service.qualify(prisma as any, {
      referredCaptainId: names[0],
      totalTrips: 4,
    });

    expect(enabled.paidRewardIds).toHaveLength(1);
    expect(state.rewards[0].status).toBe('PAID');
    expect(state.wallets.get('referrer')).toBe(50);
    expect(state.transactions).toHaveLength(1);
  });

  it('pays a batch for a referrer with the approved CaptainStatus.ACTIVE value', async () => {
    const { prisma, state } = createFakeDb();
    state.settings = settings();
    const service = new ReferralService(prisma as any);
    addCaptain(state, 'referrer', { status: CaptainStatus.ACTIVE });

    await qualifyInvitees(prisma, state, service, 10);

    expect(state.rewards).toHaveLength(1);
    expect(state.rewards[0].status).toBe('PAID');
    expect(state.wallets.get('referrer')).toBe(50);
    expect(state.transactions).toHaveLength(1);
  });

  it('keeps a suspended referrer batch PENDING and pays it after reactivation', async () => {
    const { prisma, state } = createFakeDb();
    state.settings = settings({ enabled: false });
    const service = new ReferralService(prisma as any);
    addCaptain(state, 'referrer', { status: CaptainStatus.ACTIVE });
    const names = await qualifyInvitees(prisma, state, service, 10);

    expect(state.rewards).toHaveLength(1);
    expect(state.rewards[0].status).toBe('PENDING');

    state.settings!.enabled = true;
    state.users.get('referrer')!.suspendedAt = new Date();
    await service.qualify(prisma as any, { referredCaptainId: names[0], totalTrips: 4 });

    expect(state.rewards[0].status).toBe('PENDING');
    expect(state.wallets.get('referrer')).toBeUndefined();

    state.users.get('referrer')!.suspendedAt = null;
    const paid = await service.qualify(prisma as any, {
      referredCaptainId: names[0],
      totalTrips: 4,
    });

    expect(paid.paidRewardIds).toHaveLength(1);
    expect(state.rewards[0].status).toBe('PAID');
    expect(state.wallets.get('referrer')).toBe(50);
    expect(state.transactions).toHaveLength(1);
  });

  it('does not fail when concurrent calculations insert the same batch number', async () => {
    const { prisma, state } = createFakeDb();
    state.settings = settings();
    const service = new ReferralService(prisma as any);
    addCaptain(state, 'referrer');
    const config = await service.config();
    // Force both calls to believe no batch exists so both attempt batch 1.
    (prisma.captainReferralReward as any).count = async () => 0;

    await Promise.all([
      (service as any).ensureBatches(prisma, 'referrer', 10, config),
      (service as any).ensureBatches(prisma, 'referrer', 10, config),
    ]);

    expect(state.rewards).toHaveLength(1);
    expect(state.rewards[0]).toMatchObject({ batchNumber: 1, status: 'PENDING' });
  });

  it('does not duplicate the batch or the payout when a completion repeats', async () => {
    const { prisma, state } = createFakeDb();
    state.settings = settings();
    const service = new ReferralService(prisma as any);
    addCaptain(state, 'referrer');

    const names = await qualifyInvitees(prisma, state, service, 10);
    await service.qualify(prisma as any, {
      referredCaptainId: names[9],
      totalTrips: 4,
    });

    expect(state.rewards).toHaveLength(1);
    expect(state.wallets.get('referrer')).toBe(50);
    expect(state.transactions).toHaveLength(1);
    expect(state.profiles.get('referrer')?.referralRewardsPaid).toBe(1);
  });

  it('credits the batch once when two completions race', async () => {
    const { prisma, state } = createFakeDb();
    state.settings = settings();
    const service = new ReferralService(prisma as any);
    addCaptain(state, 'referrer');

    const names = await qualifyInvitees(prisma, state, service, 9);
    addCaptain(state, 'invitee-9', { phone: '01099999999' });
    addReferral(state, 'referrer', 'invitee-9');

    await Promise.all([
      service.qualify(prisma as any, { referredCaptainId: 'invitee-9', totalTrips: 3 }),
      service.qualify(prisma as any, { referredCaptainId: 'invitee-9', totalTrips: 3 }),
    ]);

    expect(names).toHaveLength(9);
    expect(state.rewards).toHaveLength(1);
    expect(state.rewards[0].status).toBe('PAID');
    expect(state.wallets.get('referrer')).toBe(50);
    expect(state.transactions).toHaveLength(1);
    expect(state.profiles.get('referrer')?.referralRewardsPaid).toBe(1);
  });

  it('voids the referral when the referrer is not active', async () => {
    const { prisma, state } = createFakeDb();
    state.settings = settings();
    const service = new ReferralService(prisma as any);
    addCaptain(state, 'referrer', { status: CaptainStatus.SUSPENDED });
    addCaptain(state, 'invitee');
    addReferral(state, 'referrer', 'invitee');

    const outcome = await service.qualify(prisma as any, {
      referredCaptainId: 'invitee',
      totalTrips: 3,
    });

    expect(outcome).toMatchObject({ status: 'void', reason: 'REFERRER_INACTIVE' });
    expect(state.referrals[0]).toMatchObject({ status: 'VOID', voidReason: 'REFERRER_INACTIVE' });
    expect(state.rewards).toHaveLength(0);
  });

  it('voids the referral when referrer and invitee share a phone number', async () => {
    const { prisma, state } = createFakeDb();
    state.settings = settings();
    const service = new ReferralService(prisma as any);
    addCaptain(state, 'referrer', { phone: '01000000000' });
    addCaptain(state, 'invitee', { phone: '+201000000000' });
    addReferral(state, 'referrer', 'invitee');

    const outcome = await service.qualify(prisma as any, {
      referredCaptainId: 'invitee',
      totalTrips: 3,
    });

    expect(outcome).toMatchObject({ status: 'void', reason: 'SAME_PHONE' });
    expect(state.rewards).toHaveLength(0);
  });

  it('voids the referral when the national id hash matches', async () => {
    const { prisma, state } = createFakeDb();
    state.settings = settings();
    const service = new ReferralService(prisma as any);
    addCaptain(state, 'referrer', { nationalIdHash: 'same-hash' });
    addCaptain(state, 'invitee', { nationalIdHash: 'same-hash' });
    addReferral(state, 'referrer', 'invitee');

    const outcome = await service.qualify(prisma as any, {
      referredCaptainId: 'invitee',
      totalTrips: 3,
    });

    expect(outcome).toMatchObject({ status: 'void', reason: 'SAME_NATIONAL_ID' });
    expect(state.referrals[0].status).toBe('VOID');
  });

  it('honours a custom qualifyingTrips value', async () => {
    const { prisma, state } = createFakeDb();
    state.settings = settings({ qualifyingTrips: 10, referralsPerReward: 1 });
    const service = new ReferralService(prisma as any);
    addCaptain(state, 'referrer');
    addCaptain(state, 'invitee');
    addReferral(state, 'referrer', 'invitee');

    const nine = await service.qualify(prisma as any, {
      referredCaptainId: 'invitee',
      totalTrips: 9,
    });
    expect(nine.status).toBe('pending');

    const ten = await service.qualify(prisma as any, {
      referredCaptainId: 'invitee',
      totalTrips: 10,
    });
    expect(ten.status).toBe('paid');
    expect(state.rewards).toHaveLength(1);
  });
});

describe('ReferralService codes and settings', () => {
  it('returns an existing code and generates one lazily when missing', async () => {
    const { prisma, state } = createFakeDb();
    const service = new ReferralService(prisma as any);
    addCaptain(state, 'existing', { referralCode: 'WSLKEEP22' });
    addCaptain(state, 'legacy');

    await expect(service.ensureCode('existing')).resolves.toBe('WSLKEEP22');
    const generated = await service.ensureCode('legacy');

    expect(generated).toMatch(/^WSL[A-Z2-9]{6}$/);
    await expect(service.ensureCode('legacy')).resolves.toBe(generated);
    expect(state.profiles.get('legacy')?.referralCode).toBe(generated);
  });

  it('marks activatedAt when the programme is enabled from off', async () => {
    const { prisma, state } = createFakeDb();
    state.settings = settings({ enabled: false, activatedAt: null });
    const service = new ReferralService(prisma as any);

    await service.updateSettings({ enabled: true, qualifyingTrips: 4 });

    expect(state.settings).toMatchObject({ enabled: true, qualifyingTrips: 4 });
    expect(state.settings!.activatedAt).toBeInstanceOf(Date);
  });

  it('builds the captain summary with batches and the next reward distance', async () => {
    const { prisma, state } = createFakeDb();
    state.settings = settings();
    const service = new ReferralService(prisma as any);
    addCaptain(state, 'referrer');
    addCaptain(state, 'invitee-pending');
    addReferral(state, 'referrer', 'invitee-pending', 'PENDING');
    for (let i = 0; i < 10; i += 1) {
      addCaptain(state, `invitee-q-${i}`);
      addReferral(state, 'referrer', `invitee-q-${i}`, 'QUALIFIED');
    }
    state.rewards.push({
      id: 'reward-1',
      referrerId: 'referrer',
      batchNumber: 1,
      amount: new Prisma.Decimal(50),
      referralsPerReward: 10,
      status: 'PAID',
      createdAt: new Date(),
      paidAt: new Date(),
      walletTransactionId: 'tx1',
    });

    const summary = await service.captainSummary('referrer');

    expect(summary).toMatchObject({
      enabled: true,
      rewardAmount: 50,
      referralsPerReward: 10,
      qualifyingTrips: 3,
      maxRewardsPerCaptain: 5,
      invitedCount: 11,
      qualifiedCount: 10,
      paidRewards: 1,
      nextRewardIn: 10,
      totalEarned: 50,
    });
    expect(summary.code).toMatch(/^WSL[A-Z2-9]{6}$/);
  });
});
