import {
  Body,
  Controller,
  Get,
  Module,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { PrismaModule } from '../../shared/prisma/prisma.module';
import { Roles } from '../auth/auth';
import type { Actor } from '../auth/auth';
import {
  createClientSchema,
  modelSchema,
  paginationSchema,
  ruleSchema,
  thresholdSchema,
  userUpdateSchema,
} from '../common/schemas';
import type { PageQuery } from '../common/schemas';
import { AdminService } from './admin.service';

@ApiBearerAuth()
@ApiTags('Administración')
@Roles('ADMINISTRADOR')
@Controller('admin')
export class AdminController {
  constructor(private readonly service: AdminService) {}
  @Get('usuarios') users(@Query({ schema: paginationSchema }) q: PageQuery) {
    return this.service.users(q);
  }
  @Get('clientes') clients(@Query({ schema: paginationSchema }) q: PageQuery) {
    return this.service.clients(q);
  }
  @Post('clientes') createClient(
    @CurrentUser() a: Actor,
    @Body({ schema: createClientSchema }) b: z.infer<typeof createClientSchema>,
  ) {
    return this.service.createClient(a, b);
  }
  @Patch('usuarios/:id') user(
    @CurrentUser() a: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body({ schema: userUpdateSchema }) b: z.infer<typeof userUpdateSchema>,
  ) {
    return this.service.updateUser(a, id, b);
  }
  @Get('reglas') rules() {
    return this.service.rules();
  }
  @Post('reglas') rule(
    @CurrentUser() a: Actor,
    @Body({ schema: ruleSchema }) b: z.infer<typeof ruleSchema>,
  ) {
    return this.service.saveRule(a, b);
  }
  @Put('reglas/:id') updateRule(
    @CurrentUser() a: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body({ schema: ruleSchema }) b: z.infer<typeof ruleSchema>,
  ) {
    return this.service.saveRule(a, b, id);
  }
  @Get('umbral') threshold() {
    return this.service.threshold();
  }
  @Put('umbral') setThreshold(
    @CurrentUser() a: Actor,
    @Body({ schema: thresholdSchema }) b: z.infer<typeof thresholdSchema>,
  ) {
    return this.service.setThreshold(a, b.umbral);
  }
  @Get('modelos') models() {
    return this.service.models();
  }
  @Put('modelos/activo') activate(
    @CurrentUser() a: Actor,
    @Body({ schema: modelSchema }) b: z.infer<typeof modelSchema>,
  ) {
    return this.service.activate(a, b.version);
  }
  @Get('auditoria') audit(@Query({ schema: paginationSchema }) q: PageQuery) {
    return this.service.audit(q);
  }
  @Get('metricas') metrics(@Query({ schema: paginationSchema }) q: PageQuery) {
    return this.service.metrics(q);
  }
}
@Module({
  imports: [PrismaModule],
  providers: [AdminService],
  controllers: [AdminController],
})
export class AdminModule {}
