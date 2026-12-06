import { Module } from '@nestjs/common';
import { AdminSiteController } from './admin-site.controller';
import { PublicSiteController } from './public-site.controller';
import { SiteLeadsService } from './site-leads.service';
import { SiteSettingsService } from './site-settings.service';

@Module({
  controllers: [PublicSiteController, AdminSiteController],
  providers: [SiteSettingsService, SiteLeadsService],
  exports: [SiteSettingsService],
})
export class SiteModule {}
