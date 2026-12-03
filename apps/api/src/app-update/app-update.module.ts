import { Module } from '@nestjs/common';
import { AdminAppUpdateController } from './admin-app-update.controller';
import { AppUpdateController } from './app-update.controller';
import { AppUpdateService } from './app-update.service';

@Module({
  controllers: [AppUpdateController, AdminAppUpdateController],
  providers: [AppUpdateService],
  exports: [AppUpdateService],
})
export class AppUpdateModule {}
