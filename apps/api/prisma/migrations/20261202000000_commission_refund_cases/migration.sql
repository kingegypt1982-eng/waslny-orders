-- Phase C: delayed commission refunds
CREATE TYPE "CommissionRefundStatus" AS ENUM ('PENDING', 'PROCESSING', 'PAID', 'FAILED', 'CANCELLED');
CREATE TYPE "CommissionRefundSource" AS ENUM ('CLIENT_CANCEL', 'ADMIN_CANCEL');

CREATE TABLE "CommissionRefundCase" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid(),
  "orderId" TEXT NOT NULL,
  "captainId" TEXT NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'EGP',
  "source" "CommissionRefundSource" NOT NULL,
  "status" "CommissionRefundStatus" NOT NULL DEFAULT 'PENDING',
  "dueAt" TIMESTAMP(3) NOT NULL,
  "processedAt" TIMESTAMP(3),
  "cancelledByAdminId" TEXT,
  "walletTransactionId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CommissionRefundCase_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "CommissionRefundCase"
  ADD CONSTRAINT "CommissionRefundCase_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CommissionRefundCase"
  ADD CONSTRAINT "CommissionRefundCase_captainId_fkey" FOREIGN KEY ("captainId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CommissionRefundCase"
  ADD CONSTRAINT "CommissionRefundCase_cancelledByAdminId_fkey" FOREIGN KEY ("cancelledByAdminId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CommissionRefundCase"
  ADD CONSTRAINT "CommissionRefundCase_walletTransactionId_fkey" FOREIGN KEY ("walletTransactionId") REFERENCES "WalletTransaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "CommissionRefundCase_status_dueAt_idx" ON "CommissionRefundCase"("status","dueAt");
CREATE INDEX "CommissionRefundCase_captainId_createdAt_idx" ON "CommissionRefundCase"("captainId","createdAt");
ALTER TABLE "WalletTransaction" ADD COLUMN "commissionRefundCaseId" TEXT;
