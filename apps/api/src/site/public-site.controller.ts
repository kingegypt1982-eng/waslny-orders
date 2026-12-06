import { Body, Controller, Get, Header, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CreateSiteLeadDto } from './dto/create-site-lead.dto';
import { SiteLeadsService } from './site-leads.service';
import { SiteSettingsService } from './site-settings.service';

@ApiTags('Public site')
@Controller('public')
export class PublicSiteController {
  constructor(
    private readonly settings: SiteSettingsService,
    private readonly leads: SiteLeadsService,
  ) {}

  @Get('site-settings')
  @Header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300')
  siteSettings() {
    return this.settings.getPublicSettings();
  }

  @Post('leads')
  @Throttle({ default: { limit: 5, ttl: 60 * 60 * 1000 } })
  createLead(@Body() body: CreateSiteLeadDto) {
    return this.leads.create(body);
  }
}
