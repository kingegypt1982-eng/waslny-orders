-- Deliberately isolated: a PostgreSQL enum value must be committed in its own
-- migration before any later migration or query can use it.

ALTER TYPE "AdminNotificationType" ADD VALUE IF NOT EXISTS 'SOS_ALERT';
