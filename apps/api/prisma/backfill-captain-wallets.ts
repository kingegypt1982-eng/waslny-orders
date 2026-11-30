import { PrismaClient, UserRole } from '@prisma/client';

/**
 * Idempotent backfill for captain Wallet rows created before signup started
 * creating them in the same transaction as the User. Safe to re-run: it only
 * targets captains with no wallet and uses skipDuplicates for races.
 *
 *   npm run wallets:backfill-captains
 */
async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    const missing = await prisma.user.findMany({
      where: { role: UserRole.CAPTAIN, wallet: null },
      select: { id: true },
    });
    if (missing.length === 0) {
      console.log('Captain wallets are complete; nothing to backfill.');
      return;
    }
    const result = await prisma.wallet.createMany({
      data: missing.map((user) => ({ userId: user.id, balance: 0, currency: 'EGP' })),
      skipDuplicates: true,
    });
    console.log(`Captain wallet backfill complete (created=${result.count}, checked=${missing.length}).`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('Captain wallet backfill failed:', error instanceof Error ? error.message : 'unknown error');
  process.exit(1);
});
