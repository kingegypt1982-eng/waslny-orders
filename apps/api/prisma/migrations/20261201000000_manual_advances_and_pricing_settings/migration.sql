-- Phase B: manual captain advances/settlements + pricing settings

ALTER TYPE "WalletTransactionType" ADD VALUE IF NOT EXISTS 'ADVANCE';
ALTER TYPE "WalletTransactionType" ADD VALUE IF NOT EXISTS 'ADVANCE_RECOVERY';

ALTER TABLE "PricingSettings"
  ADD COLUMN IF NOT EXISTS "manualCreditMaxAmount" DECIMAL(12,2) NOT NULL DEFAULT 200,
  ADD COLUMN IF NOT EXISTS "advanceMaxOpenTotal" DECIMAL(12,2) NOT NULL DEFAULT 400,
  ADD COLUMN IF NOT EXISTS "commissionRefundDelayHours" INTEGER NOT NULL DEFAULT 24,
  ADD COLUMN IF NOT EXISTS "captainReleaseRefundDelayed" BOOLEAN NOT NULL DEFAULT false;

DO $$ BEGIN
  CREATE TYPE "CaptainAdvanceKind" AS ENUM ('ADVANCE', 'SETTLEMENT');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "CaptainAdvanceStatus" AS ENUM ('OPEN', 'RECOVERED', 'CLOSED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "CaptainAdvance" (
  "id" TEXT NOT NULL,
  "captainId" TEXT NOT NULL,
  "createdByAdminId" TEXT NOT NULL,
  "closedByAdminId" TEXT,
  "kind" "CaptainAdvanceKind" NOT NULL,
  "status" "CaptainAdvanceStatus" NOT NULL DEFAULT 'OPEN',
  "amount" DECIMAL(12,2) NOT NULL,
  "remainingAmount" DECIMAL(12,2) NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'EGP',
  "reason" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "closeNote" TEXT,
  "recoveredAt" TIMESTAMP(3),
  "closedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CaptainAdvance_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "CaptainAdvance_idempotencyKey_key" ON "CaptainAdvance"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "CaptainAdvance_captainId_status_createdAt_idx" ON "CaptainAdvance"("captainId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "CaptainAdvance_status_createdAt_idx" ON "CaptainAdvance"("status", "createdAt");

DO $$ BEGIN
  ALTER TABLE "CaptainAdvance" ADD CONSTRAINT "CaptainAdvance_captainId_fkey"
    FOREIGN KEY ("captainId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "CaptainAdvance" ADD CONSTRAINT "CaptainAdvance_createdByAdminId_fkey"
    FOREIGN KEY ("createdByAdminId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "CaptainAdvance" ADD CONSTRAINT "CaptainAdvance_closedByAdminId_fkey"
    FOREIGN KEY ("closedByAdminId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "WalletTransaction" ADD COLUMN IF NOT EXISTS "advanceId" TEXT;
CREATE INDEX IF NOT EXISTS "WalletTransaction_advanceId_type_idx" ON "WalletTransaction"("advanceId", "type");

DO $$ BEGIN
  ALTER TABLE "WalletTransaction" ADD CONSTRAINT "WalletTransaction_advanceId_fkey"
    FOREIGN KEY ("advanceId") REFERENCES "CaptainAdvance"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "AdvanceRecovery" (
  "id" TEXT NOT NULL,
  "advanceId" TEXT NOT NULL,
  "topUpId" TEXT NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AdvanceRecovery_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "AdvanceRecovery_advanceId_topUpId_key" ON "AdvanceRecovery"("advanceId", "topUpId");
CREATE INDEX IF NOT EXISTS "AdvanceRecovery_topUpId_createdAt_idx" ON "AdvanceRecovery"("topUpId", "createdAt");

DO $$ BEGIN
  ALTER TABLE "AdvanceRecovery" ADD CONSTRAINT "AdvanceRecovery_advanceId_fkey"
    FOREIGN KEY ("advanceId") REFERENCES "CaptainAdvance"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "AdvanceRecovery" ADD CONSTRAINT "AdvanceRecovery_topUpId_fkey"
    FOREIGN KEY ("topUpId") REFERENCES "TopUp"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
