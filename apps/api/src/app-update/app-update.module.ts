import { Module } from '@nestjs/common';
import { AdminAppUpdateController } from './admin-app-update.controller';
import { AppUpdateController } from './app-update.controller';
import { AppUpdateService } from './app-update.service';
import { PublicAppDownloadController } from './public-app-download.controller';

@Module({
  controllers: [
    AppUpdateController,
    PublicAppDownloadController,
    AdminAppUpdateController,
  ],
  providers: [AppUpdateService],
  exports: [AppUpdateService],
})
export class AppUpdateModule {}
