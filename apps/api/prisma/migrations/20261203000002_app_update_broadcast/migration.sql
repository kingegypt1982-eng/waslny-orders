-- Additive only: new enum value, new tables and a backfill from the legacy
-- single-token column. No existing column or row is dropped or rewritten.

ALTER TYPE "NotificationType" ADD VALUE 'APP_UPDATE';

CREATE TABLE "AppSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "latestVersion" TEXT NOT NULL DEFAULT '1.0.2',
    "minimumVersion" TEXT NOT NULL DEFAULT '1.0.0',
    "downloadUrl" TEXT,
    "releaseNotes" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AppSettings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AppBroadcast" (
    "id" TEXT NOT NULL,
    "sentByAdminId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "targetedCount" INTEGER NOT NULL,
    "successCount" INTEGER NOT NULL,
    "failureCount" INTEGER NOT NULL,
    "inAppCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AppBroadcast_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DeviceToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "platform" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DeviceToken_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DeviceToken_token_key" ON "DeviceToken"("token");
CREATE INDEX "DeviceToken_userId_idx" ON "DeviceToken"("userId");
CREATE INDEX "AppBroadcast_createdAt_idx" ON "AppBroadcast"("createdAt");

ALTER TABLE "DeviceToken" ADD CONSTRAINT "DeviceToken_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill the token each captain already had, so the first broadcast reaches
-- existing installs without waiting for them to reopen the app. ON CONFLICT
-- keeps this migration safe if it is ever re-run or a duplicate token exists.
INSERT INTO "DeviceToken" ("id", "userId", "token", "createdAt", "lastSeenAt")
SELECT gen_random_uuid()::text, "userId", "fcmToken", NOW(), NOW()
FROM "CaptainProfile"
WHERE "fcmToken" IS NOT NULL AND btrim("fcmToken") <> ''
ON CONFLICT ("token") DO NOTHING;
