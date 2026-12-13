-- Additive only: captain referral settings, referrals, rewards and the two
-- CaptainProfile columns. No existing column is changed and no data is
-- backfilled; codes are generated lazily for existing captains by the API.

-- New wallet movement for referral rewards.
ALTER TYPE "WalletTransactionType" ADD VALUE IF NOT EXISTS 'REFERRAL_BONUS';

CREATE TYPE "ReferralStatus" AS ENUM ('PENDING', 'QUALIFIED', 'VOID');
CREATE TYPE "ReferralRewardStatus" AS ENUM ('PENDING', 'PAID', 'CAPPED');

ALTER TABLE "CaptainProfile"
  ADD COLUMN "referralCode" TEXT,
  ADD COLUMN "referralRewardsPaid" INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX "CaptainProfile_referralCode_key" ON "CaptainProfile"("referralCode");

CREATE TABLE "ReferralSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "rewardAmount" DECIMAL(12,2) NOT NULL DEFAULT 50,
    "referralsPerReward" INTEGER NOT NULL DEFAULT 10,
    "qualifyingTrips" INTEGER NOT NULL DEFAULT 3,
    "maxRewardsPerCaptain" INTEGER DEFAULT 5,
    "activatedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReferralSettings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CaptainReferral" (
    "id" TEXT NOT NULL,
    "referrerId" TEXT NOT NULL,
    "referredCaptainId" TEXT NOT NULL,
    "referralCode" TEXT NOT NULL,
    "status" "ReferralStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "qualifiedAt" TIMESTAMP(3),
    "voidedAt" TIMESTAMP(3),
    "voidReason" TEXT,

    CONSTRAINT "CaptainReferral_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CaptainReferral_referredCaptainId_key" ON "CaptainReferral"("referredCaptainId");
CREATE INDEX "CaptainReferral_referrerId_status_idx" ON "CaptainReferral"("referrerId", "status");
CREATE INDEX "CaptainReferral_status_createdAt_idx" ON "CaptainReferral"("status", "createdAt");

CREATE TABLE "CaptainReferralReward" (
    "id" TEXT NOT NULL,
    "referrerId" TEXT NOT NULL,
    "batchNumber" INTEGER NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "referralsPerReward" INTEGER NOT NULL,
    "status" "ReferralRewardStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paidAt" TIMESTAMP(3),
    "walletTransactionId" TEXT,

    CONSTRAINT "CaptainReferralReward_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CaptainReferralReward_referrerId_batchNumber_key" ON "CaptainReferralReward"("referrerId", "batchNumber");
CREATE UNIQUE INDEX "CaptainReferralReward_walletTransactionId_key" ON "CaptainReferralReward"("walletTransactionId");
CREATE INDEX "CaptainReferralReward_referrerId_status_idx" ON "CaptainReferralReward"("referrerId", "status");
CREATE INDEX "CaptainReferralReward_status_createdAt_idx" ON "CaptainReferralReward"("status", "createdAt");

ALTER TABLE "CaptainReferral" ADD CONSTRAINT "CaptainReferral_referrerId_fkey"
  FOREIGN KEY ("referrerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CaptainReferral" ADD CONSTRAINT "CaptainReferral_referredCaptainId_fkey"
  FOREIGN KEY ("referredCaptainId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CaptainReferralReward" ADD CONSTRAINT "CaptainReferralReward_referrerId_fkey"
  FOREIGN KEY ("referrerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
