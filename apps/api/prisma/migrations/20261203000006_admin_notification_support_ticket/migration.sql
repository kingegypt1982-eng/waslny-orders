-- Deliberately isolated: PostgreSQL enum values must be committed before use.
-- The support tables are created by 20261203000005_support_tickets.

ALTER TYPE "AdminNotificationType" ADD VALUE IF NOT EXISTS 'SUPPORT_TICKET';
