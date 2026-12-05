import { OrdersScheduler } from './orders.scheduler';
import { OrdersService } from './orders.service';

describe('OrdersScheduler', () => {
  const orders = {
    expireStaleSearches: jest.fn(),
    processDueCommissionRefunds: jest.fn(),
    autoCompleteDeliveredOrders: jest.fn(),
  };
  const scheduler = new OrdersScheduler(orders as unknown as OrdersService);

  beforeEach(() => {
    jest.clearAllMocks();
    orders.expireStaleSearches.mockResolvedValue({ checked: 0, expired: 0 });
    orders.processDueCommissionRefunds.mockResolvedValue({ claimed: 0, processed: 0, skipped: 0 });
    orders.autoCompleteDeliveredOrders.mockResolvedValue({ checked: 0, completed: 0 });
  });

  it('runs the expiry sweep', async () => {
    orders.expireStaleSearches.mockResolvedValue({ checked: 3, expired: 2 });

    await scheduler.expireSearches();

    expect(orders.expireStaleSearches).toHaveBeenCalledTimes(1);
  });

  it('runs commission refund processing', async () => {
    orders.processDueCommissionRefunds.mockResolvedValue({ claimed: 2, processed: 2, skipped: 0 });

    await scheduler.processCommissionRefunds();

    expect(orders.processDueCommissionRefunds).toHaveBeenCalledTimes(1);
  });

  it('runs due delivery auto-completion', async () => {
    orders.autoCompleteDeliveredOrders.mockResolvedValue({ checked: 2, completed: 1 });

    await scheduler.autoCompleteDelivered();

    expect(orders.autoCompleteDeliveredOrders).toHaveBeenCalledTimes(1);
  });

  it('tick runs all three jobs', async () => {
    await scheduler.tick();

    expect(orders.expireStaleSearches).toHaveBeenCalledTimes(1);
    expect(orders.processDueCommissionRefunds).toHaveBeenCalledTimes(1);
    expect(orders.autoCompleteDeliveredOrders).toHaveBeenCalledTimes(1);
  });

  it('does not stack overlapping cycles', async () => {
    let release: (value: unknown) => void = () => undefined;
    const pending = new Promise((resolve) => { release = resolve; });
    orders.expireStaleSearches.mockReturnValue(pending);

    const first = scheduler.tick();
    await scheduler.tick();
    expect(orders.expireStaleSearches).toHaveBeenCalledTimes(1);

    release({ checked: 0, expired: 0 });
    await first;
  });

  it('swallows service failures so the next cycle still runs', async () => {
    orders.expireStaleSearches.mockRejectedValue(new Error('database is down'));
    orders.processDueCommissionRefunds.mockRejectedValue(new Error('database is down'));
    orders.autoCompleteDeliveredOrders.mockRejectedValue(new Error('database is down'));

    await expect(scheduler.tick()).resolves.toBeUndefined();
  });
});
