-- Additive only: aggregate app-download counters for the admin dashboard.
-- No IP address, User-Agent or user id is stored, only a coarse source and
-- device label.
CREATE TABLE "AppDownload" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "source" TEXT NOT NULL DEFAULT 'other',
    "device" TEXT NOT NULL DEFAULT 'other',

    CONSTRAINT "AppDownload_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AppDownload_createdAt_idx" ON "AppDownload"("createdAt");
