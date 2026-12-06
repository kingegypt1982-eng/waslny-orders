import { NotFoundException } from '@nestjs/common';
import { SiteLeadStatus, SiteLeadType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SiteLeadsService } from './site-leads.service';

function lead(overrides: Record<string, unknown> = {}) {
  return {
    id: 'lead-1',
    type: SiteLeadType.COURIER,
    name: 'Ali',
    phone: '+201012345678',
    city: 'Cairo',
    vehicleType: 'BIKE',
    notes: null,
    consent: true,
    status: SiteLeadStatus.NEW,
    adminNote: null,
    createdAt: new Date('2026-12-06T10:00:00Z'),
    updatedAt: new Date('2026-12-06T10:00:00Z'),
    ...overrides,
  };
}

function build() {
  const prisma = {
    siteLead: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue(lead()),
      findMany: jest.fn().mockResolvedValue([lead()]),
      count: jest.fn().mockResolvedValue(1),
      update: jest.fn().mockResolvedValue(lead({ status: SiteLeadStatus.CONTACTED })),
      delete: jest.fn().mockResolvedValue(lead()),
    },
  };
  return { service: new SiteLeadsService(prisma as unknown as PrismaService), prisma };
}

const validInput = {
  type: SiteLeadType.COURIER,
  name: '  Ali  ',
  phone: '+201012345678',
  city: '  Cairo ',
  vehicleType: ' BIKE ',
  notes: '  please call  ',
  consent: true,
};

describe('SiteLeadsService.create', () => {
  it('stores a trimmed courier lead and returns a generic success', async () => {
    const { service, prisma } = build();
    await expect(service.create(validInput)).resolves.toEqual({ ok: true });
    expect(prisma.siteLead.create).toHaveBeenCalledWith({
      data: {
        type: SiteLeadType.COURIER,
        name: 'Ali',
        phone: '+201012345678',
        city: 'Cairo',
        vehicleType: 'BIKE',
        notes: 'please call',
        consent: true,
      },
    });
  });

  it('ignores vehicleType for client leads', async () => {
    const { service, prisma } = build();
    await service.create({ ...validInput, type: SiteLeadType.CLIENT });
    expect(prisma.siteLead.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ vehicleType: null }),
    });
  });

  it('silently accepts a filled honeypot without storing', async () => {
    const { service, prisma } = build();
    await expect(
      service.create({ ...validInput, honeypot: 'http://spam.example' }),
    ).resolves.toEqual({ ok: true });
    expect(prisma.siteLead.findFirst).not.toHaveBeenCalled();
    expect(prisma.siteLead.create).not.toHaveBeenCalled();
  });

  it('silently accepts a duplicate phone/type inside 24 hours', async () => {
    const { service, prisma } = build();
    prisma.siteLead.findFirst.mockResolvedValue({ id: 'old' });
    await expect(service.create(validInput)).resolves.toEqual({ ok: true });

    const where = prisma.siteLead.findFirst.mock.calls[0][0].where;
    expect(where.phone).toBe('+201012345678');
    expect(where.type).toBe(SiteLeadType.COURIER);
    expect(where.createdAt.gte).toBeInstanceOf(Date);
    expect(prisma.siteLead.create).not.toHaveBeenCalled();
  });
});

describe('SiteLeadsService admin helpers', () => {
  it('combines type/status filters with name and phone search', async () => {
    const { service, prisma } = build();
    await service.list({
      type: SiteLeadType.COURIER,
      status: SiteLeadStatus.NEW,
      search: '0101',
      take: 10,
      skip: 20,
    });

    const args = prisma.siteLead.findMany.mock.calls[0][0];
    expect(args.take).toBe(10);
    expect(args.skip).toBe(20);
    expect(args.where.type).toBe(SiteLeadType.COURIER);
    expect(args.where.status).toBe(SiteLeadStatus.NEW);
    expect(args.where.OR).toEqual([
      { name: { contains: '0101', mode: 'insensitive' } },
      { phone: { contains: '0101' } },
      { phone: { contains: '101' } },
    ]);
    expect(prisma.siteLead.count).toHaveBeenCalledWith({
      where: args.where,
    });
  });

  it('uses default pagination when none is supplied', async () => {
    const { service, prisma } = build();
    await expect(service.list({})).resolves.toEqual({
      items: [lead()],
      total: 1,
      take: 25,
      skip: 0,
    });
    expect(prisma.siteLead.findMany.mock.calls[0][0].where).toEqual({});
  });

  it('updates only the supplied fields and clears a blank admin note', async () => {
    const { service, prisma } = build();
    await service.update('lead-1', {
      status: SiteLeadStatus.CONTACTED,
      adminNote: null,
    });
    expect(prisma.siteLead.update).toHaveBeenCalledWith({
      where: { id: 'lead-1' },
      data: { status: SiteLeadStatus.CONTACTED, adminNote: null },
    });
  });

  it('maps a missing row to 404 on update and delete', async () => {
    const { service, prisma } = build();
    prisma.siteLead.update.mockRejectedValue({ code: 'P2025' });
    prisma.siteLead.delete.mockRejectedValue({ code: 'P2025' });

    await expect(service.update('missing', {})).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.remove('missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('exports a BOM-prefixed CSV and escapes commas/quotes', async () => {
    const { service, prisma } = build();
    prisma.siteLead.findMany.mockResolvedValue([
      lead({ name: 'Ali, "The Fast"', notes: 'line1\nline2', adminNote: null }),
    ]);

    const csv = await service.exportCsv({});

    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('id,type,name,phone,city');
    expect(csv).toContain('"Ali, ""The Fast"""');
    expect(csv).toContain('"line1\nline2"');
    expect(prisma.siteLead.findMany).toHaveBeenCalledWith({
      where: {},
      orderBy: { createdAt: 'desc' },
      take: 5000,
    });
  });
});
