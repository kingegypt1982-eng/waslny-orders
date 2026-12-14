import {
  Body,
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
import { AdminSosQueryDto } from './dto/admin-sos-query.dto';
import { SosNoteDto } from './dto/sos-note.dto';
import { UpdateEmergencyNumbersDto } from './dto/update-emergency-numbers.dto';
import { SosService } from './sos.service';

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, AdminPermissionGuard)
@Roles('ADMIN')
@Controller('admin/sos')
export class AdminSosController {
  constructor(private readonly sos: SosService) {}

  @Get()
  @AdminSection('OPERATIONS')
  list(@Query() query: AdminSosQueryDto) {
    return this.sos.list(query);
  }

  @Get('count')
  @AdminSection('OPERATIONS')
  count() {
    return this.sos.activeCount();
  }

  @Get('settings')
  @AdminSection('OPERATIONS')
  getSettings() {
    return this.sos.getEmergencySettings();
  }

  @Patch('settings')
  @AdminSection('OPERATIONS')
  updateSettings(@Body() body: UpdateEmergencyNumbersDto) {
    return this.sos.updateEmergencySettings(body);
  }

  @Post(':id/acknowledge')
  @AdminSection('OPERATIONS')
  acknowledge(
    @CurrentUser() user: { id: string },
    @Param('id') id: string,
  ) {
    return this.sos.acknowledge(user.id, id);
  }

  @Post(':id/resolve')
  @AdminSection('OPERATIONS')
  resolve(
    @CurrentUser() user: { id: string },
    @Param('id') id: string,
    @Body() body: SosNoteDto,
  ) {
    return this.sos.resolve(user.id, id, body.note);
  }

  @Post(':id/false-alarm')
  @AdminSection('OPERATIONS')
  falseAlarm(
    @CurrentUser() user: { id: string },
    @Param('id') id: string,
    @Body() body: SosNoteDto,
  ) {
    return this.sos.markFalseAlarm(user.id, id, body.note);
  }
}
