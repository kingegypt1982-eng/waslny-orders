-- Prevent duplicate delayed refund cases for same order/captain/source
CREATE UNIQUE INDEX "CommissionRefundCase_orderId_captainId_source_key" ON "CommissionRefundCase"("orderId", "captainId", "source");
