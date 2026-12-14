import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { AdminSection } from '../admin/admin-access.decorators';
import { AdminPermissionGuard } from '../admin/admin-permission.guard';
import { UpdateWelcomeOfferSettingsDto } from './dto/update-welcome-offer-settings.dto';
import { WelcomeOfferCandidatesQueryDto } from './dto/welcome-offer-candidates-query.dto';
import { WelcomeOfferService } from './welcome-offer.service';

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, AdminPermissionGuard)
@Roles('ADMIN')
@Controller('admin/welcome-offer')
export class AdminWelcomeOfferController {
  constructor(private readonly welcomeOffer: WelcomeOfferService) {}

  @Get()
  @AdminSection('GROWTH')
  overview() {
    return this.welcomeOffer.overview();
  }

  @Patch('settings')
  @AdminSection('GROWTH')
  updateSettings(@Body() body: UpdateWelcomeOfferSettingsDto) {
    return this.welcomeOffer.updateSettings(body);
  }

  @Get('candidates')
  @AdminSection('GROWTH')
  candidates(@Query() query: WelcomeOfferCandidatesQueryDto) {
    return this.welcomeOffer.candidates(query);
  }

  @Post('grants/:captainId')
  @AdminSection('GROWTH')
  async grant(
    @Param('captainId') captainId: string,
    @CurrentUser() user: { id: string },
  ) {
    const outcome = await this.welcomeOffer.grantToCaptain(captainId, user.id);
    if (outcome.granted) {
      return { granted: true, alreadyGranted: false, grant: outcome.grant };
    }
    if (outcome.reason === 'already_granted') {
      return {
        granted: false,
        alreadyGranted: true,
        grant: outcome.grant ?? null,
      };
    }
    if (outcome.reason === 'limit_reached') {
      throw new ConflictException(
        'Welcome offer captain limit has been reached; raise the limit first',
      );
    }
    throw new BadRequestException(
      'Welcome offer is disabled; enable it before granting',
    );
  }
}
