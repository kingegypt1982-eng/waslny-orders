-- Additive only: admin sub-roles, per-section access levels and the admin audit
-- trail. No existing table or column is changed and no data is backfilled.
--
-- Existing users with role ADMIN but no AdminProfile stay full owners (the API
-- treats a missing profile as OWNER), so no script or seed is required.

CREATE TYPE "AdminSection" AS ENUM ('OPERATIONS', 'CAPTAINS', 'SUPPORT', 'FINANCE', 'GROWTH');
CREATE TYPE "AdminAccessLevel" AS ENUM ('VIEW', 'EDIT');
CREATE TYPE "AdminAuditOutcome" AS ENUM ('SUCCESS', 'DENIED', 'FAILED');

CREATE TABLE "AdminProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "isOwner" BOOLEAN NOT NULL DEFAULT false,
    "disabledAt" TIMESTAMP(3),
    "createdByAdminId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdminProfile_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AdminSectionAccess" (
    "id" TEXT NOT NULL,
    "adminProfileId" TEXT NOT NULL,
    "section" "AdminSection" NOT NULL,
    "level" "AdminAccessLevel" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminSectionAccess_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AdminAuditLog" (
    "id" TEXT NOT NULL,
    "adminId" TEXT,
    "method" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "targetId" TEXT,
    "statusCode" INTEGER NOT NULL,
    "outcome" "AdminAuditOutcome" NOT NULL,
    "bodySummary" JSONB,
    "ip" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminAuditLog_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AdminProfile_userId_key" ON "AdminProfile"("userId");
CREATE INDEX "AdminProfile_isOwner_idx" ON "AdminProfile"("isOwner");

CREATE UNIQUE INDEX "AdminSectionAccess_adminProfileId_section_key" ON "AdminSectionAccess"("adminProfileId", "section");
CREATE INDEX "AdminSectionAccess_section_idx" ON "AdminSectionAccess"("section");

CREATE INDEX "AdminAuditLog_adminId_createdAt_idx" ON "AdminAuditLog"("adminId", "createdAt");
CREATE INDEX "AdminAuditLog_createdAt_idx" ON "AdminAuditLog"("createdAt");

ALTER TABLE "AdminProfile" ADD CONSTRAINT "AdminProfile_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AdminSectionAccess" ADD CONSTRAINT "AdminSectionAccess_adminProfileId_fkey"
    FOREIGN KEY ("adminProfileId") REFERENCES "AdminProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
