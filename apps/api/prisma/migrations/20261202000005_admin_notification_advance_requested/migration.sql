-- New admin-notification type for captain advance requests.
-- Kept in its own migration (separate from table creation) per project
-- convention — the same pattern as 20261202000001_add_refunded_status.

ALTER TYPE "AdminNotificationType"
ADD VALUE 'ADVANCE_REQUESTED' AFTER 'CLIENT_REGISTERED';
