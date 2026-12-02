-- SAFE MANUAL REVIEW SCRIPT (DO NOT RUN AUTOMATICALLY)
-- Purpose: convert an account that was wrongly created as CLIENT into CAPTAIN
-- by creating the missing CaptainProfile with the same defaults used by auth.service.
-- Review every row before executing. No rows are updated.

BEGIN;

-- 1) Review candidate
SELECT u.id, u.email, u.name, u.role, u.phone, u."createdAt", c.id AS captain_profile_id, c.status
FROM "User" u
LEFT JOIN "CaptainProfile" c ON c."userId" = u.id
WHERE u.email = lower('<EMAIL_HERE>');

-- 2) Safety checks
SELECT
  EXISTS (SELECT 1 FROM "User" u WHERE u.email = lower('<EMAIL_HERE>') AND u.role = 'CLIENT') AS is_client,
  EXISTS (SELECT 1 FROM "CaptainProfile" c JOIN "User" u ON u.id = c."userId" WHERE u.email = lower('<EMAIL_HERE>')) AS has_profile,
  EXISTS (SELECT 1 FROM "User" u WHERE u.email = lower('<EMAIL_HERE>') AND u.role = 'ADMIN') AS is_admin;

-- 3) Create missing CaptainProfile defaults (same as register/google new captain)
-- Replace <USER_ID> after confirming step 1.
INSERT INTO "CaptainProfile" (
  "id", "userId",
  "nationalIdDocument", "nationalIdBackDocument",
  "licenseDocument", "licenseBackDocument",
  "vehicleDocument", "vehicleBackDocument",
  "vehiclePhotoDocument", "profilePhotoDocument",
  "vehicleType", "vehiclePlate",
  "vehicleMake", "vehicleModel", "vehicleColor",
  "status", "createdAt", "updatedAt"
)
SELECT
  'cpt_' || md5(random()::text || clock_timestamp()::text),
  u.id,
  'PENDING_UPLOAD', NULL,
  'PENDING_UPLOAD', NULL,
  'PENDING_UPLOAD', NULL,
  'PENDING_UPLOAD', 'PENDING_UPLOAD',
  NULL, NULL,
  NULL, NULL, NULL,
  'PENDING', NOW(), NOW()
FROM "User" u
WHERE u.id = '<USER_ID>'
  AND u.role = 'CLIENT'
  AND NOT EXISTS (SELECT 1 FROM "CaptainProfile" c WHERE c."userId" = u.id);

-- 4) Promote role only when profile exists and account is not admin
UPDATE "User"
SET role = 'CAPTAIN', "updatedAt" = NOW()
WHERE id = '<USER_ID>'
  AND role = 'CLIENT'
  AND EXISTS (SELECT 1 FROM "CaptainProfile" c WHERE c."userId" = "User".id);

-- 5) Verify
SELECT u.id, u.email, u.role, c.id AS captain_profile_id, c.status,
       c."nationalIdDocument", c."licenseDocument", c."vehicleDocument", c."vehiclePhotoDocument", c."profilePhotoDocument"
FROM "User" u
LEFT JOIN "CaptainProfile" c ON c."userId" = u.id
WHERE u.id = '<USER_ID>';

ROLLBACK; -- change to COMMIT only after manual review
