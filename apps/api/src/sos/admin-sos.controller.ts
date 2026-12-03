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
import { AdminSosQueryDto } from './dto/admin-sos-query.dto';
import { SosNoteDto } from './dto/sos-note.dto';
import { UpdateEmergencyNumbersDto } from './dto/update-emergency-numbers.dto';
import { SosService } from './sos.service';

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
@Controller('admin/sos')
export class AdminSosController {
  constructor(private readonly sos: SosService) {}

  @Get()
  list(@Query() query: AdminSosQueryDto) {
    return this.sos.list(query);
  }

  @Get('count')
  count() {
    return this.sos.activeCount();
  }

  @Get('settings')
  getSettings() {
    return this.sos.getEmergencySettings();
  }

  @Patch('settings')
  updateSettings(@Body() body: UpdateEmergencyNumbersDto) {
    return this.sos.updateEmergencySettings(body);
  }

  @Post(':id/acknowledge')
  acknowledge(
    @CurrentUser() user: { id: string },
    @Param('id') id: string,
  ) {
    return this.sos.acknowledge(user.id, id);
  }

  @Post(':id/resolve')
  resolve(
    @CurrentUser() user: { id: string },
    @Param('id') id: string,
    @Body() body: SosNoteDto,
  ) {
    return this.sos.resolve(user.id, id, body.note);
  }

  @Post(':id/false-alarm')
  falseAlarm(
    @CurrentUser() user: { id: string },
    @Param('id') id: string,
    @Body() body: SosNoteDto,
  ) {
    return this.sos.markFalseAlarm(user.id, id, body.note);
  }
}
