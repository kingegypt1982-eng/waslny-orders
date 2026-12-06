-- Additive only: records when the visitor consented to be contacted.
ALTER TABLE "SiteLead" ADD COLUMN "consentAt" TIMESTAMP(3);
