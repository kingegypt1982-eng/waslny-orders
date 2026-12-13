import {
  Body,
  Controller,
  Get,
  Patch,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { UpdateReferralSettingsDto } from './dto/update-referral-settings.dto';
import { ReferralService } from './referral.service';

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
@Controller('admin/referrals')
export class AdminReferralsController {
  constructor(private readonly referrals: ReferralService) {}

  @Get()
  overview() {
    return this.referrals.overview();
  }

  @Patch('settings')
  updateSettings(
    @Body() body: UpdateReferralSettingsDto,
    @CurrentUser() _user: { id: string },
  ) {
    return this.referrals.updateSettings(body);
  }
}
