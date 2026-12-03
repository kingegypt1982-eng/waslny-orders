import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/auth.decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  ClearDeviceTokenDto,
  DeviceTokenDto,
  DeviceTokenStatusDto,
} from '../firebase/device-token.dto';
import { FcmService } from '../firebase/fcm.service';
import { NotificationsService } from './notifications.service';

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
   * Registers this device for pushes for any role (client or captain). The
   * legacy captain-only alias under /captains still exists for older builds,
   * but both routes share DeviceTokenDto and write through FcmService, so
   * there is a single writer for the DeviceToken table.
   */
  @Post('device-token')
  async registerDeviceToken(
    @CurrentUser() user: { id: string },
    @Body() body: DeviceTokenDto,
  ) {
    await this.fcm.registerFcmToken(user.id, body.token, body.platform);
    return { registered: true };
  }

  /**
   * Profile diagnostics: is the token currently on this device registered for
   * this account? The raw token is only compared, never returned.
   */
  @Post('device-token/status')
  async deviceTokenStatus(
    @CurrentUser() user: { id: string },
    @Body() body: DeviceTokenStatusDto,
  ) {
    return {
      registered: await this.fcm.isDeviceTokenRegistered(user.id, body.token),
    };
  }

  @Post('device-token/clear')
  async clearDeviceToken(
    @CurrentUser() user: { id: string },
    @Body() body: ClearDeviceTokenDto,
  ) {
    await this.fcm.clearFcmToken(user.id, body?.token);
    return { cleared: true };
  }

  /**
   * Profile diagnostics: sends a real trip-alert push so the captain can
   * confirm the Android channel, sound and vibration on this device.
   */
  @Post('test-trip-alert')
  testTripAlert(@CurrentUser() user: { id: string }) {
    return this.fcm.sendTestTripAlert(user.id);
  }

  @Post('read-all') readAll(@CurrentUser() user: { id: string }) {
    return this.notifications.markAllRead(user.id);
  }

  @Patch(':id/read') read(
    @CurrentUser() user: { id: string },
    @Param('id') id: string,
  ) {
    return this.notifications.markRead(user.id, id);
  }
}
