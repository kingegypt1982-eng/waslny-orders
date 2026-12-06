-- Additive only: public website settings and registration leads. No existing
-- table, column, enum or index is changed.

CREATE TYPE "SiteLeadType" AS ENUM ('CLIENT', 'COURIER');
CREATE TYPE "SiteLeadStatus" AS ENUM ('NEW', 'CONTACTED', 'CONVERTED', 'REJECTED');

CREATE TABLE "SiteSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "facebookUrl" TEXT,
    "instagramUrl" TEXT,
    "tiktokUrl" TEXT,
    "whatsappNumber" TEXT,
    "supportEmail" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SiteSettings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SiteLead" (
    "id" TEXT NOT NULL,
    "type" "SiteLeadType" NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "vehicleType" TEXT,
    "notes" TEXT,
    "consent" BOOLEAN NOT NULL DEFAULT false,
    "status" "SiteLeadStatus" NOT NULL DEFAULT 'NEW',
    "adminNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SiteLead_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SiteLead_status_createdAt_idx" ON "SiteLead"("status", "createdAt");
CREATE INDEX "SiteLead_phone_type_idx" ON "SiteLead"("phone", "type");
