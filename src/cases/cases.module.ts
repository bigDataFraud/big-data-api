import {
  Body,
  Controller,
  Get,
  HttpCode,
  Module,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { PrismaModule } from '../../shared/prisma/prisma.module';
import { Roles } from '../auth/auth';
import type { Actor } from '../auth/auth';
import { closeSchema, paginationSchema } from '../common/schemas';
import type { PageQuery } from '../common/schemas';
import { CasesService } from './cases.service';

@ApiBearerAuth()
@ApiTags('Casos')
@Roles('OPERADOR')
@Controller('casos')
export class CasesController {
  constructor(private readonly service: CasesService) {}
  @Get()
  list(@Query({ schema: paginationSchema }) q: PageQuery) {
    return this.service.list(q);
  }
  @Get(':id')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.detail(id);
  }
  @Post(':id/cerrar')
  @HttpCode(200)
  close(
    @CurrentUser() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body({ schema: closeSchema }) body: z.infer<typeof closeSchema>,
  ) {
    return this.service.close(actor, id, body);
  }
}
@Module({
  imports: [PrismaModule],
  providers: [CasesService],
  controllers: [CasesController],
})
export class CasesModule {}
