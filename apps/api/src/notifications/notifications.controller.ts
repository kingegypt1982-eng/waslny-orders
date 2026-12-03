import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';
import { CurrentUser } from '../auth/auth.decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { FcmService } from '../firebase/fcm.service';
import { NotificationsService } from './notifications.service';

class DeviceTokenDto {
  @IsString() token: string;
  @IsOptional() @IsString() platform?: string;
}

class ClearDeviceTokenDto {
  @IsOptional() @IsString() token?: string;
}

@ApiTags('Notifications')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly fcm: FcmService,
  ) {}

  @Get() list(@CurrentUser() user: { id: string }) {
    return this.notifications.list(user.id);
  }

  @Get('unread-count') unreadCount(@CurrentUser() user: { id: string }) {
    return this.notifications.unreadCount(user.id);
  }

  /**
   * Registers this device for pushes for any role. The captain-only endpoint
   * under /captains stays for older app builds, but support replies must reach
   * clients too.
   */
  @Post('device-token')
  async registerDeviceToken(
    @CurrentUser() user: { id: string },
    @Body() body: DeviceTokenDto,
  ) {
    if (!body.token?.trim()) {
      throw new BadRequestException('FCM token is required');
    }
    await this.fcm.registerFcmToken(user.id, body.token.trim(), body.platform);
    return { registered: true };
  }

  @Post('device-token/clear')
  async clearDeviceToken(
    @CurrentUser() user: { id: string },
    @Body() body: ClearDeviceTokenDto,
  ) {
    await this.fcm.clearFcmToken(user.id, body?.token);
    return { cleared: true };
  }

  @Post('read-all') readAll(@CurrentUser() user: { id: string }) {
    return this.notifications.markAllRead(user.id);
  }

  @Patch(':id/read') read(@CurrentUser() user: { id: string }, @Param('id') id: string) {
    return this.notifications.markRead(user.id, id);
  }
}
