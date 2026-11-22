import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '@nestjs/authentication';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { Roles } from '../auth/auth';
import type { Actor } from '../auth/auth';
import { manualSchema, paginationSchema } from '../common/schemas';
import type { PageQuery } from '../common/schemas';
import { TransactionsService } from './transactions.service';
import { ImportService } from './import.service';

@ApiBearerAuth()
@ApiTags('Transacciones')
@Roles('USUARIO_FINAL')
@Controller('transacciones')
export class TransactionsController {
  constructor(
    private readonly service: TransactionsService,
    private readonly imports: ImportService,
  ) {}
  @Post()
  @HttpCode(202)
  create(
    @CurrentUser() actor: Actor,
    @Body({ schema: manualSchema }) body: z.infer<typeof manualSchema>,
  ) {
    return this.service.create(actor, body);
  }
  @Get()
  list(
    @CurrentUser() actor: Actor,
    @Query({ schema: paginationSchema }) q: PageQuery,
  ) {
    return this.service.list(actor, q);
  }
  @Post('importaciones')
  @HttpCode(202)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['archivo'],
      properties: { archivo: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(
    FileInterceptor('archivo', {
      limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 },
    }),
  )
  upload(
    @CurrentUser() actor: Actor,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    return this.imports.create(actor, file?.buffer);
  }
  @Get('importaciones/:id')
  job(@CurrentUser() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.imports.detail(actor, id);
  }
  @Get('importaciones/:id/filas')
  rows(
    @CurrentUser() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Query({ schema: paginationSchema }) q: PageQuery,
  ) {
    return this.imports.rows(actor, id, q.page, q.limit);
  }
  @Get(':id')
  detail(@CurrentUser() actor: Actor, @Param('id') id: string) {
    return this.service.detail(actor, id);
  }
  @Post(':id/reanalizar')
  @HttpCode(202)
  retry(@CurrentUser() actor: Actor, @Param('id') id: string) {
    return this.service.retry(actor, id);
  }
}
@ApiBearerAuth()
@ApiTags('Comercios')
@Controller('comercios')
export class MerchantsController {
  constructor(private readonly service: TransactionsService) {}
  @Get()
  list(@Query({ schema: paginationSchema }) q: PageQuery) {
    return this.service.merchants(q);
  }
}
