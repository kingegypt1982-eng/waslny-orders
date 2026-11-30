-- Add an optional motorbike photo document. Existing captains keep their current
-- status: the new column defaults to PENDING_UPLOAD and is only required when a
-- PENDING or REJECTED application is approved.
ALTER TABLE "CaptainProfile" ADD COLUMN "vehiclePhotoDocument" TEXT NOT NULL DEFAULT 'PENDING_UPLOAD';
