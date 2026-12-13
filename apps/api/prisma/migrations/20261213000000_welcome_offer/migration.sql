-- Additive only: welcome offer settings, one grant per captain, and the two
-- optional order audit columns. No existing column is changed and no data is
-- backfilled; the settings row is created by the API on first read.

-- New wallet movement for the welcome bonus credit.
ALTER TYPE "WalletTransactionType" ADD VALUE IF NOT EXISTS 'WELCOME_BONUS';

ALTER TABLE "Order"
  ADD COLUMN "commissionPercentApplied" DECIMAL(5,2),
  ADD COLUMN "welcomeOfferGrantId" TEXT;

CREATE TABLE "WelcomeOfferSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "captainLimit" INTEGER NOT NULL DEFAULT 50,
    "bonusAmount" DECIMAL(12,2) NOT NULL DEFAULT 100,
    "promoCommissionPercent" DECIMAL(5,2) NOT NULL DEFAULT 5,
    "durationDays" INTEGER NOT NULL DEFAULT 30,
    "grantedCount" INTEGER NOT NULL DEFAULT 0,
    "activatedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WelcomeOfferSettings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "WelcomeBonusGrant" (
    "id" TEXT NOT NULL,
    "captainId" TEXT NOT NULL,
    "bonusAmount" DECIMAL(12,2) NOT NULL,
    "promoCommissionPercent" DECIMAL(5,2) NOT NULL,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "promoEndsAt" TIMESTAMP(3) NOT NULL,
    "grantedByAdminId" TEXT,

    CONSTRAINT "WelcomeBonusGrant_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WelcomeBonusGrant_captainId_key" ON "WelcomeBonusGrant"("captainId");
CREATE INDEX "WelcomeBonusGrant_promoEndsAt_idx" ON "WelcomeBonusGrant"("promoEndsAt");
CREATE INDEX "WelcomeBonusGrant_grantedAt_idx" ON "WelcomeBonusGrant"("grantedAt");

ALTER TABLE "WelcomeBonusGrant"
  ADD CONSTRAINT "WelcomeBonusGrant_captainId_fkey"
  FOREIGN KEY ("captainId") REFERENCES "User"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
