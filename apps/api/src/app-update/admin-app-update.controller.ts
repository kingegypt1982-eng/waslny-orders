import {
  Body,
  Controller,
  Get,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { AppUpdateService } from './app-update.service';
import { UpdateAppSettingsDto } from './dto/update-app-settings.dto';

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
@Controller('admin/app-update')
export class AdminAppUpdateController {
  constructor(private readonly appUpdate: AppUpdateService) {}

  @Get()
  overview() {
    return this.appUpdate.getAdminOverview();
  }

  @Get('audience')
  audience() {
    return this.appUpdate.audience();
  }

  @Get('downloads')
  downloads() {
    return this.appUpdate.getDownloadStats();
  }

  @Patch()
  update(@Body() body: UpdateAppSettingsDto) {
    return this.appUpdate.updateSettings(body);
  }

  @Post('broadcast')
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  broadcast(@CurrentUser() user: { id: string }) {
    return this.appUpdate.broadcast(user.id);
  }
}
