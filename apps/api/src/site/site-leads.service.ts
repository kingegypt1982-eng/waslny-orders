import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, SiteLead, SiteLeadType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AdminSiteLeadsQueryDto } from './dto/admin-site-leads-query.dto';
import { CreateSiteLeadDto } from './dto/create-site-lead.dto';
import { UpdateSiteLeadDto } from './dto/update-site-lead.dto';
import { asciiDigits } from './phone.util';

const DUPLICATE_WINDOW_MS = 24 * 60 * 60 * 1000;
const DEFAULT_TAKE = 25;
const MAX_EXPORT_ROWS = 5000;

/**
 * Excel/LibreOffice treat cells starting with `= + - @`, tab or CR as
 * formulas. Prefix such values with a single quote so an exported note can
 * never execute in a spreadsheet.
 */
function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

@Injectable()
export class SiteLeadsService {
  constructor(private readonly prisma: PrismaService) {}

  private buildWhere(
    query: Pick<AdminSiteLeadsQueryDto, 'type' | 'status' | 'search'>,
  ): Prisma.SiteLeadWhereInput {
    const where: Prisma.SiteLeadWhereInput = {};
    if (query.type) where.type = query.type;
    if (query.status) where.status = query.status;

    const search = query.search?.trim();
    if (search) {
      const digits = asciiDigits(search).replace(/\D/g, '');
      const phoneTerms = new Set<string>();
      if (digits) {
        phoneTerms.add(digits);
        if (digits.startsWith('0')) phoneTerms.add(digits.slice(1));
      }
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        ...[...phoneTerms].map((term) => ({ phone: { contains: term } })),
      ];
    }
    return where;
  }

  /**
   * Public submission. Honeypot hits and recent duplicates receive the same
   * success response but are not stored, so a bot cannot tell them apart.
   */
  async create(input: CreateSiteLeadDto): Promise<{ ok: true }> {
    if (input.honeypot?.trim()) return { ok: true };

    const phone = input.phone.trim();
    const since = new Date(Date.now() - DUPLICATE_WINDOW_MS);
    const duplicate = await this.prisma.siteLead.findFirst({
      where: { phone, type: input.type, createdAt: { gte: since } },
      select: { id: true },
    });
    if (duplicate) return { ok: true };

    await this.prisma.siteLead.create({
      data: {
        type: input.type,
        name: input.name.trim(),
        phone,
        city: input.city.trim(),
        vehicleType:
          input.type === SiteLeadType.COURIER
            ? input.vehicleType?.trim() || null
            : null,
        notes: input.notes?.trim() || null,
        consent: true,
        consentAt: new Date(),
      },
    });
    return { ok: true };
  }

  async list(query: AdminSiteLeadsQueryDto) {
    const take = query.take ?? DEFAULT_TAKE;
    const skip = query.skip ?? 0;
    const where = this.buildWhere(query);
    const [items, total] = await Promise.all([
      this.prisma.siteLead.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take,
        skip,
      }),
      this.prisma.siteLead.count({ where }),
    ]);
    return { items, total, take, skip };
  }

  async update(id: string, input: UpdateSiteLeadDto): Promise<SiteLead> {
    const data: Prisma.SiteLeadUpdateInput = {};
    if (input.status !== undefined) data.status = input.status;
    if (input.adminNote !== undefined) data.adminNote = input.adminNote;

    try {
      return await this.prisma.siteLead.update({ where: { id }, data });
    } catch (error) {
      if ((error as { code?: string })?.code === 'P2025') {
        throw new NotFoundException('Lead not found');
      }
      throw error;
    }
  }

  /** Permanent delete for privacy requests. */
  async remove(id: string): Promise<{ deleted: true }> {
    try {
      await this.prisma.siteLead.delete({ where: { id } });
      return { deleted: true };
    } catch (error) {
      if ((error as { code?: string })?.code === 'P2025') {
        throw new NotFoundException('Lead not found');
      }
      throw error;
    }
  }

  async exportCsv(query: AdminSiteLeadsQueryDto): Promise<string> {
    const rows = await this.prisma.siteLead.findMany({
      where: this.buildWhere(query),
      orderBy: { createdAt: 'desc' },
      take: MAX_EXPORT_ROWS,
    });
    const header = [
      'id',
      'type',
      'name',
      'phone',
      'city',
      'vehicleType',
      'notes',
      'consent',
      'consentAt',
      'status',
      'adminNote',
      'createdAt',
      'updatedAt',
    ];
    const lines = [
      header.join(','),
      ...rows.map((row) =>
        [
          row.id,
          row.type,
          row.name,
          row.phone,
          row.city,
          row.vehicleType,
          row.notes,
          row.consent,
          row.consentAt?.toISOString(),
          row.status,
          row.adminNote,
          row.createdAt.toISOString(),
          row.updatedAt.toISOString(),
        ]
          .map(csvCell)
          .join(','),
      ),
    ];
    // BOM so Excel opens Arabic names in UTF-8.
    return `\uFEFF${lines.join('\r\n')}\r\n`;
  }
}
