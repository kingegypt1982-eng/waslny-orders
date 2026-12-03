import {
  Body,
  Controller,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { CreateSosDto } from './dto/create-sos.dto';
import { SosNoteDto } from './dto/sos-note.dto';
import { SosService } from './sos.service';

@ApiTags('SOS')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('CAPTAIN')
@Controller('sos')
export class SosController {
  constructor(private readonly sos: SosService) {}

  @Post()
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  create(
    @CurrentUser() user: { id: string },
    @Body() body: CreateSosDto,
  ) {
    return this.sos.create(user.id, body);
  }

  @Post(':id/cancel')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  cancel(
    @CurrentUser() user: { id: string },
    @Param('id') id: string,
    @Body() body: SosNoteDto,
  ) {
    return this.sos.cancelByCaptain(user.id, id, body.note);
  }
}
