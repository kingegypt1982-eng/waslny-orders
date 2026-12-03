-- Additive only: defaults keep every existing PricingSettings row valid and
-- preserve the previous behaviour (35 completed trips, no top-up requirement).
ALTER TABLE "PricingSettings"
  ADD COLUMN "advanceMinCompletedTrips" INTEGER NOT NULL DEFAULT 35,
  ADD COLUMN "advanceRequiresTopUp" BOOLEAN NOT NULL DEFAULT false;
