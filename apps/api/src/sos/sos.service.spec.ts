import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { SosStatus } from '@prisma/client';
import { SosService } from './sos.service';

function setup() {
  const prisma = {
    user: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'c1',
        name: 'Captain One',
        phone: '01000000000',
        suspendedAt: null,
      }),
    },
    order: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'o1',
        reference: 'REF-1',
        captainId: 'c1',
      }),
    },
    sosAlert: {
      create: jest.fn().mockImplementation(async ({ data }) => ({
        id: 'sos1',
        ...data,
        status: SosStatus.ACTIVE,
        createdAt: new Date('2026-01-01T00:00:00Z'),
      })),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn().mockImplementation(async ({ where, data }) => ({
        id: where.id,
        ...data,
      })),
    },
    appSettings: {
      upsert: jest.fn().mockResolvedValue({
        emergencyNumber1: '122',
        emergencyNumber2: '123',
      }),
    },
  };
  const adminNotifications = { create: jest.fn().mockResolvedValue(undefined) };
  const webhook = { notify: jest.fn().mockResolvedValue(undefined) };
  const service = new SosService(
    prisma as never,
    adminNotifications as never,
    webhook as never,
  );
  return { service, prisma, adminNotifications, webhook };
}

describe('SosService', () => {
  it('saves the alert first, then notifies admins and the optional webhook', async () => {
    const { service, prisma, adminNotifications, webhook } = setup();

    const result = await service.create('c1', {
      orderId: 'o1',
      latitude: 30.1,
      longitude: 31.2,
      accuracy: 8,
    });

    expect(result.delivered).toBe(true);
    expect(prisma.sosAlert.create).toHaveBeenCalledWith({
      data: {
        userId: 'c1',
        orderId: 'o1',
        latitude: 30.1,
        longitude: 31.2,
        accuracy: 8,
      },
    });
    expect(adminNotifications.create).toHaveBeenCalledWith(
      'SOS_ALERT',
      expect.any(String),
      expect.stringContaining('Captain One'),
      expect.objectContaining({ sosId: 'sos1', captainId: 'c1' }),
    );
    expect(webhook.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        alertId: 'sos1',
        captainName: 'Captain One',
        orderReference: 'REF-1',
      }),
    );
  });

  it('rejects an order that belongs to another captain', async () => {
    const { service, prisma } = setup();
    prisma.order.findUnique.mockResolvedValue({
      id: 'o1',
      reference: 'REF-1',
      captainId: 'someone-else',
    });

    await expect(
      service.create('c1', { orderId: 'o1' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.sosAlert.create).not.toHaveBeenCalled();
  });

  it('rejects a suspended captain', async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue({
      id: 'c1',
      name: 'Captain One',
      phone: null,
      suspendedAt: new Date(),
    });

    await expect(service.create('c1', {})).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.sosAlert.create).not.toHaveBeenCalled();
  });

  it('records who acknowledged and resolved an alert', async () => {
    const { service, prisma } = setup();
    prisma.sosAlert.findUnique
      .mockResolvedValueOnce({ id: 'sos1', status: SosStatus.ACTIVE })
      .mockResolvedValueOnce({ id: 'sos1' });

    await service.acknowledge('admin1', 'sos1');
    expect(prisma.sosAlert.update).toHaveBeenCalledWith({
      where: { id: 'sos1' },
      data: expect.objectContaining({
        status: SosStatus.ACKNOWLEDGED,
        acknowledgedById: 'admin1',
      }),
    });

    await service.resolve('admin1', 'sos1', 'Captain reached safely');
    expect(prisma.sosAlert.update).toHaveBeenLastCalledWith({
      where: { id: 'sos1' },
      data: expect.objectContaining({
        status: SosStatus.RESOLVED,
        resolvedById: 'admin1',
        resolutionNote: 'Captain reached safely',
      }),
    });
  });

  it('lets the captain close their own alert as a false alarm', async () => {
    const { service, prisma } = setup();
    prisma.sosAlert.findFirst.mockResolvedValue({
      id: 'sos1',
      status: SosStatus.ACTIVE,
    });

    await service.cancelByCaptain('c1', 'sos1', 'I am safe');

    expect(prisma.sosAlert.update).toHaveBeenCalledWith({
      where: { id: 'sos1' },
      data: expect.objectContaining({
        status: SosStatus.FALSE_ALARM,
        resolutionNote: 'I am safe',
      }),
    });
  });
});
