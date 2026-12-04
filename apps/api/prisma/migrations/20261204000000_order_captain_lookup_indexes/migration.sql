-- Additive only: supports the captain's order list (newest first) and the
-- completed-trip lookups used by earnings/advance eligibility.
CREATE INDEX IF NOT EXISTS "Order_captainId_createdAt_idx"
  ON "Order"("captainId", "createdAt");

CREATE INDEX IF NOT EXISTS "Order_captainId_status_completedAt_idx"
  ON "Order"("captainId", "status", "completedAt");
