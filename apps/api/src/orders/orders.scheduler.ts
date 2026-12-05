import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { OrdersService } from './orders.service';

/**
 * Drives OrdersService.expireStaleSearches(),
 * OrdersService.processDueCommissionRefunds(), and
 * OrdersService.autoCompleteDeliveredOrders() every 60 seconds.
 * Overlap guard: a slow cycle skips instead of stacking (single instance;
 * multi-instance deployments would need a distributed lock instead).
 */
@Injectable()
export class OrdersScheduler {
  private readonly logger = new Logger(OrdersScheduler.name);
  private running = false;

  constructor(private readonly orders: OrdersService) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await Promise.all([
        this.expireSearches(),
        this.processCommissionRefunds(),
        this.autoCompleteDelivered(),
      ]);
    } finally {
      this.running = false;
    }
  }

  async expireSearches() {
    try {
      const result = await this.orders.expireStaleSearches();
      if (result.expired > 0) {
        this.logger.log(`expired order searches: checked=${result.checked} cancelled=${result.expired}`);
      }
    } catch {
      // Static text only: error details could echo request internals.
      this.logger.error('order expiry cycle failed');
    }
  }

  async processCommissionRefunds() {
    try {
      const result = await this.orders.processDueCommissionRefunds();
      if (result.processed > 0 || result.skipped > 0) {
        this.logger.log(
          `commission refunds: claimed=${result.claimed} processed=${result.processed} skipped=${result.skipped}`,
        );
      }
    } catch {
      this.logger.error('commission refund cycle failed');
    }
  }

  async autoCompleteDelivered() {
    try {
      const result = await this.orders.autoCompleteDeliveredOrders();
      if (result.completed > 0) {
        this.logger.log(
          `auto-completed delivered orders: checked=${result.checked} completed=${result.completed}`,
        );
      }
    } catch {
      // Static text only: error details could echo request internals.
      this.logger.error('auto-complete cycle failed');
    }
  }
}
