import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Patch,
  Put,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/auth.decorators';
import { RolesGuard } from '../auth/roles.guard';
import { AdminSection, AuditRead } from '../admin/admin-access.decorators';
import { AdminPermissionGuard } from '../admin/admin-permission.guard';
import { AdminSiteLeadsQueryDto } from './dto/admin-site-leads-query.dto';
import { UpdateSiteLeadDto } from './dto/update-site-lead.dto';
import { UpdateSiteSettingsDto } from './dto/update-site-settings.dto';
import { SiteLeadsService } from './site-leads.service';
import { SiteSettingsService } from './site-settings.service';

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, AdminPermissionGuard)
@Roles('ADMIN')
@Controller('admin')
export class AdminSiteController {
  constructor(
    private readonly settings: SiteSettingsService,
    private readonly leads: SiteLeadsService,
  ) {}

  @Get('site-settings')
  @AdminSection('GROWTH')
  @Header('Cache-Control', 'no-store')
  getSettings() {
    return this.settings.getAdminSettings();
  }

  @Put('site-settings')
  @AdminSection('GROWTH')
  @Header('Cache-Control', 'no-store')
  saveSettings(@Body() body: UpdateSiteSettingsDto) {
    return this.settings.saveSettings(body);
  }

  @Get('leads/export')
  @AdminSection('CAPTAINS')
  @AuditRead()
  @Header('Cache-Control', 'no-store')
  async exportLeads(@Query() query: AdminSiteLeadsQueryDto) {
    const csv = await this.leads.exportCsv(query);
    return new StreamableFile(Buffer.from(csv, 'utf8'), {
      type: 'text/csv; charset=utf-8',
      disposition: 'attachment; filename="site-leads.csv"',
    });
  }

  @Get('leads')
  @AdminSection('CAPTAINS')
  @Header('Cache-Control', 'no-store')
  listLeads(@Query() query: AdminSiteLeadsQueryDto) {
    return this.leads.list(query);
  }

  @Patch('leads/:id')
  @AdminSection('CAPTAINS')
  @Header('Cache-Control', 'no-store')
  updateLead(@Param('id') id: string, @Body() body: UpdateSiteLeadDto) {
    return this.leads.update(id, body);
  }

  @Delete('leads/:id')
  @AdminSection('CAPTAINS')
  @Header('Cache-Control', 'no-store')
  deleteLead(@Param('id') id: string) {
    return this.leads.remove(id);
  }
}
