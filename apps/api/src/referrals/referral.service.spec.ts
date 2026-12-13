import { Prisma } from '@prisma/client';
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
            rewardAmount: new Prisma.Decimal(100),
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
            reward: state.rewards.find((reward) => reward.referralId === row.id) ?? null,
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
      findMany: async ({ where }: any = {}) =>
        state.rewards
          .filter((row) => matches(row, where))
          .sort((a, b) => Number(a.createdAt) - Number(b.createdAt)),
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
      status: options.status ?? 'ACTIVE',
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
    rewardAmount: new Prisma.Decimal(100),
    qualifyingTrips: 3,
    maxRewardsPerCaptain: 5,
    activatedAt: null,
    updatedAt: new Date(),
    ...overrides,
  };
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

  it('qualifies at the threshold and credits the reward wallet once', async () => {
    const { prisma, state } = createFakeDb();
    state.settings = settings();
    const service = new ReferralService(prisma as any);
    addCaptain(state, 'referrer', { referralCode: 'WSLABCDEF' });
    addCaptain(state, 'invitee');
    addReferral(state, 'referrer', 'invitee');

    const outcome = await service.qualify(prisma as any, {
      referredCaptainId: 'invitee',
      totalTrips: 3,
    });

    expect(outcome.status).toBe('paid');
    expect(state.referrals[0].status).toBe('QUALIFIED');
    expect(state.rewards[0]).toMatchObject({ status: 'PAID', referrerId: 'referrer' });
    expect(state.wallets.get('referrer')).toBe(100);
    expect(state.transactions).toHaveLength(1);
    expect(state.transactions[0]).toMatchObject({ type: 'REFERRAL_BONUS' });
    expect(Number(state.transactions[0].amount)).toBe(100);
    expect(state.profiles.get('referrer')?.referralRewardsPaid).toBe(1);

    await service.qualify(prisma as any, {
      referredCaptainId: 'invitee',
      totalTrips: 4,
    });

    expect(state.rewards).toHaveLength(1);
    expect(state.wallets.get('referrer')).toBe(100);
    expect(state.transactions).toHaveLength(1);
  });

  it('defers the payout while disabled and pays it on the next calculation after enabling', async () => {
    const { prisma, state } = createFakeDb();
    state.settings = settings({ enabled: false });
    const service = new ReferralService(prisma as any);
    addCaptain(state, 'referrer');
    addCaptain(state, 'invitee');
    addReferral(state, 'referrer', 'invitee');

    const disabled = await service.qualify(prisma as any, {
      referredCaptainId: 'invitee',
      totalTrips: 3,
    });

    expect(disabled.status).toBe('qualified');
    expect(state.referrals[0].status).toBe('QUALIFIED');
    expect(state.rewards[0].status).toBe('PENDING');
    expect(state.wallets.get('referrer')).toBeUndefined();

    state.settings!.enabled = true;
    const enabled = await service.qualify(prisma as any, {
      referredCaptainId: 'invitee',
      totalTrips: 4,
    });

    expect(enabled.paidRewardIds).toHaveLength(1);
    expect(state.rewards[0].status).toBe('PAID');
    expect(state.wallets.get('referrer')).toBe(100);
    expect(state.transactions).toHaveLength(1);
  });

  it('voids the referral when the referrer is not active', async () => {
    const { prisma, state } = createFakeDb();
    state.settings = settings();
    const service = new ReferralService(prisma as any);
    addCaptain(state, 'referrer', { status: 'SUSPENDED' });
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
    state.settings = settings({ qualifyingTrips: 10 });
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
  });

  it.each([9, 10, 20])('caps paid rewards at maxRewardsPerCaptain with %i referrals', async (count) => {
    const { prisma, state } = createFakeDb();
    state.settings = settings({ maxRewardsPerCaptain: 5 });
    const service = new ReferralService(prisma as any);
    addCaptain(state, 'referrer');
    for (let i = 0; i < count; i += 1) {
      const invitee = `invitee-${i}`;
      addCaptain(state, invitee);
      addReferral(state, 'referrer', invitee);
    }

    for (let i = 0; i < count; i += 1) {
      await service.qualify(prisma as any, {
        referredCaptainId: `invitee-${i}`,
        totalTrips: 3,
      });
    }

    expect(state.rewards.filter((reward) => reward.status === 'PAID')).toHaveLength(5);
    expect(state.rewards.filter((reward) => reward.status === 'CAPPED')).toHaveLength(count - 5);
    expect(state.wallets.get('referrer')).toBe(500);
    expect(state.transactions).toHaveLength(5);
    expect(state.profiles.get('referrer')?.referralRewardsPaid).toBe(5);
    expect(state.referrals.filter((referral) => referral.status === 'QUALIFIED')).toHaveLength(count);
  });

  it('pays every reward when maxRewardsPerCaptain is null', async () => {
    const { prisma, state } = createFakeDb();
    state.settings = settings({ maxRewardsPerCaptain: null });
    const service = new ReferralService(prisma as any);
    addCaptain(state, 'referrer');
    for (let i = 0; i < 7; i += 1) {
      addCaptain(state, `invitee-${i}`);
      addReferral(state, 'referrer', `invitee-${i}`);
    }

    for (let i = 0; i < 7; i += 1) {
      await service.qualify(prisma as any, {
        referredCaptainId: `invitee-${i}`,
        totalTrips: 3,
      });
    }

    expect(state.rewards.filter((reward) => reward.status === 'PAID')).toHaveLength(7);
    expect(state.wallets.get('referrer')).toBe(700);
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

  it('builds the captain summary with counts and earnings', async () => {
    const { prisma, state } = createFakeDb();
    state.settings = settings();
    const service = new ReferralService(prisma as any);
    addCaptain(state, 'referrer');
    addCaptain(state, 'invitee-1');
    addCaptain(state, 'invitee-2');
    addReferral(state, 'referrer', 'invitee-1', 'QUALIFIED');
    addReferral(state, 'referrer', 'invitee-2', 'PENDING');
    state.rewards.push({
      id: 'reward-1',
      referralId: 'ref-invitee-1',
      referrerId: 'referrer',
      referredCaptainId: 'invitee-1',
      amount: new Prisma.Decimal(100),
      status: 'PAID',
      createdAt: new Date(),
      paidAt: new Date(),
      walletTransactionId: 'tx1',
    });

    const summary = await service.captainSummary('referrer');

    expect(summary).toMatchObject({
      enabled: true,
      rewardAmount: 100,
      qualifyingTrips: 3,
      maxRewardsPerCaptain: 5,
      invitedCount: 2,
      qualifiedCount: 1,
      paidRewards: 1,
      totalEarned: 100,
    });
    expect(summary.code).toMatch(/^WSL[A-Z2-9]{6}$/);
  });
});
