-- Additive only: per-document re-upload requests made by an admin.
-- Existing document columns, statuses and endpoints are unchanged.
ALTER TABLE "CaptainProfile" ADD COLUMN "documentReview" JSONB;
