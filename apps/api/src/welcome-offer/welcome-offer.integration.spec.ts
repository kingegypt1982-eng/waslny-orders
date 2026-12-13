import { PrismaClient } from '@prisma/client';
import { WelcomeOfferService } from './welcome-offer.service';

/**
 * Optional real-database check for the atomic grant claim.
 *
 * It only runs when TEST_DATABASE_URL points to a disposable Postgres database
 * that already has the migrations applied (including 20261213000000). Without
 * the variable the whole suite is skipped, so CI stays green.
 */
const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeDb = testDatabaseUrl ? describe : describe.skip;

describeDb('Welcome offer grants (integration)', () => {
  const prefix = `welcome-offer-it-${Date.now()}`;
  const createdUserIds: string[] = [];
  let prisma: PrismaClient;
  let service: WelcomeOfferService;
  let previousSettings: any;

  beforeAll(async () => {
    prisma = new PrismaClient({
      datasources: { db: { url: testDatabaseUrl } },
    });
    service = new WelcomeOfferService(
      prisma as any,
      { create: async () => ({ id: 'notification' }) } as any,
      { notifyUser: async () => undefined } as any,
    );
    previousSettings = await prisma.welcomeOfferSettings.findUnique({
      where: { id: 'default' },
    });

    const createCaptain = async (suffix: string) => {
      const user = await prisma.user.create({
        data: {
          email: `${prefix}-${suffix}@example.test`,
          name: `Integration ${suffix}`,
          role: 'CAPTAIN',
        },
      });
      createdUserIds.push(user.id);
      return user.id;
    };

    const first = await createCaptain('a');
    const second = await createCaptain('b');

    await prisma.welcomeOfferSettings.upsert({
      where: { id: 'default' },
      update: { enabled: true, captainLimit: 1, grantedCount: 0 },
      create: { id: 'default', enabled: true, captainLimit: 1, grantedCount: 0 },
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    if (createdUserIds.length) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    if (previousSettings) {
      await prisma.welcomeOfferSettings.update({
        where: { id: 'default' },
        data: {
          enabled: previousSettings.enabled,
          captainLimit: previousSettings.captainLimit,
          grantedCount: previousSettings.grantedCount,
        },
      });
    } else {
      await prisma.welcomeOfferSettings.deleteMany({ where: { id: 'default' } });
    }
    await prisma.$disconnect();
  });

  it('grants exactly one bonus when two captains race for the last slot', async () => {
    const [first, second] = createdUserIds;
    const outcomes = await Promise.all([
      service.ensureGrant(first),
      service.ensureGrant(second),
    ]);

    expect(outcomes.filter((outcome) => outcome.granted)).toHaveLength(1);
    const grants = await prisma.welcomeBonusGrant.findMany({
      where: { captainId: { in: createdUserIds } },
    });
    expect(grants).toHaveLength(1);
    const settings = await prisma.welcomeOfferSettings.findUnique({ where: { id: 'default' } });
    expect(settings?.grantedCount).toBe(1);
  });
});
