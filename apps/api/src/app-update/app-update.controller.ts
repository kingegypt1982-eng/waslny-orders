import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AppUpdateService } from './app-update.service';

@ApiTags('App')
@Controller('app')
export class AppUpdateController {
  constructor(private readonly appUpdate: AppUpdateService) {}

  /**
   * Public on purpose: the app must be able to check for an update before (or
   * without) a signed-in session. A failure here never blocks the app; the
   * client treats a missing/failed response as "no update information".
   */
  @Get('version')
  version(
    @Query('version') version?: string,
    @Query('platform') platform?: string,
  ) {
    return this.appUpdate.getVersion(version, platform);
  }
}
