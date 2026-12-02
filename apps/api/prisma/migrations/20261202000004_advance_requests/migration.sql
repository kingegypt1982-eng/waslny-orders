-- CreateEnum
CREATE TYPE "AdvanceRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateTable
CREATE TABLE "AdvanceRequest" (
    "id" TEXT NOT NULL,
    "captainId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "reason" TEXT NOT NULL,
    "status" "AdvanceRequestStatus" NOT NULL DEFAULT 'PENDING',
    "adminNote" TEXT,
    "advanceId" TEXT,
    "reviewedByAdminId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "reviewedAt" TIMESTAMP(3),

    CONSTRAINT "AdvanceRequest_pkey" PRIMARY KEY ("id")
);

-- One PENDING advance request per captain, enforced by the database so two
-- concurrent submissions cannot both win the race. This is a PARTIAL unique
-- index on purpose: Prisma cannot express WHERE clauses in schema.prisma, and
-- a full @@unique([captainId, status]) would wrongly allow only one APPROVED
-- request ever. KNOWN DRIFT: `prisma migrate diff` will propose DROPping this
-- index because the schema cannot represent it — keep the index, do not
-- silence the check by deleting it.
CREATE UNIQUE INDEX "AdvanceRequest_captainId_pending_key"
    ON "AdvanceRequest"("captainId") WHERE "status" = 'PENDING';

-- CreateIndex
CREATE INDEX "AdvanceRequest_captainId_createdAt_idx" ON "AdvanceRequest"("captainId", "createdAt");

-- AddForeignKey
ALTER TABLE "AdvanceRequest" ADD CONSTRAINT "AdvanceRequest_captainId_fkey" FOREIGN KEY ("captainId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
