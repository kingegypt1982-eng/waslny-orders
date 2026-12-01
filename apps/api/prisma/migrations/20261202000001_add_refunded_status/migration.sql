-- Phase C: add REFUNDED status to CommissionRefundStatus enum

ALTER TYPE "CommissionRefundStatus" 
ADD VALUE 'REFUNDED' AFTER 'PAID';