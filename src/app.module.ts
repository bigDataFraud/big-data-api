import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from '../shared/prisma/prisma.module';
import { AuthModule, PermissionsModule } from './auth/auth';
import { TransactionsModule } from './transactions/transactions.module';
import { AnalysisModule } from './analysis/analysis.module';
import { CasesModule } from './cases/cases.module';
import { AdminModule } from './admin/admin.module';
import { APP_FILTER, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { StandardSchemaValidationPipe } from '@nestjs/common';
import { ApiExceptionFilter, PresentationInterceptor } from './common/http';

@Module({
  imports: [
    PrismaModule,
    AuthModule,
    PermissionsModule,
    TransactionsModule,
    AnalysisModule,
    CasesModule,
    AdminModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    { provide: APP_PIPE, useClass: StandardSchemaValidationPipe },
    { provide: APP_INTERCEPTOR, useClass: PresentationInterceptor },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
  ],
})
export class AppModule {}
