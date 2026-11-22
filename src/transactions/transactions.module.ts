import { Module } from '@nestjs/common';
import { PrismaModule } from '../../shared/prisma/prisma.module';
import { TransactionsService } from './transactions.service';
import { ImportService } from './import.service';
import {
  MerchantsController,
  TransactionsController,
} from './transactions.controller';

@Module({
  imports: [PrismaModule],
  providers: [TransactionsService, ImportService],
  controllers: [TransactionsController, MerchantsController],
})
export class TransactionsModule {}
