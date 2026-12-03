-- Additive only: emergency-number columns with safe defaults and a new alert
-- table. The SOS_ALERT enum value lives in its own migration because
-- PostgreSQL requires an added enum value to be committed before use.

CREATE TYPE "SosStatus" AS ENUM ('ACTIVE', 'ACKNOWLEDGED', 'RESOLVED', 'FALSE_ALARM');

ALTER TABLE "AppSettings"
    ADD COLUMN "emergencyNumber1" TEXT NOT NULL DEFAULT '122',
    ADD COLUMN "emergencyNumber2" TEXT NOT NULL DEFAULT '123';

CREATE TABLE "SosAlert" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "orderId" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "accuracy" DOUBLE PRECISION,
    "status" "SosStatus" NOT NULL DEFAULT 'ACTIVE',
    "note" TEXT,
    "acknowledgedById" TEXT,
    "acknowledgedAt" TIMESTAMP(3),
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolutionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SosAlert_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SosAlert_status_createdAt_idx" ON "SosAlert"("status", "createdAt");
CREATE INDEX "SosAlert_userId_createdAt_idx" ON "SosAlert"("userId", "createdAt");

ALTER TABLE "SosAlert" ADD CONSTRAINT "SosAlert_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SosAlert" ADD CONSTRAINT "SosAlert_orderId_fkey"
    FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SosAlert" ADD CONSTRAINT "SosAlert_acknowledgedById_fkey"
    FOREIGN KEY ("acknowledgedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SosAlert" ADD CONSTRAINT "SosAlert_resolvedById_fkey"
    FOREIGN KEY ("resolvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
