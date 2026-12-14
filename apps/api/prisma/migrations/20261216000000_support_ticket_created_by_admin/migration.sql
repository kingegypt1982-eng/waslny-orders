-- Additive only: record which admin opened a support ticket. User-created
-- tickets keep NULL. No existing column is changed and no data is backfilled.

ALTER TABLE "SupportTicket" ADD COLUMN "createdByAdminId" TEXT;

CREATE INDEX "SupportTicket_createdByAdminId_idx" ON "SupportTicket"("createdByAdminId");

ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_createdByAdminId_fkey"
    FOREIGN KEY ("createdByAdminId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
