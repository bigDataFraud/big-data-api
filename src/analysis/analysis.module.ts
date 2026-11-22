import { Module } from '@nestjs/common';
import { PrismaModule } from '../../shared/prisma/prisma.module';
import { AnalysisService } from './analysis.service';
import { HistoryService } from './history.service';
import { InferenceClient } from './inference.client';
import { WorkerService } from './worker.service';

@Module({
  imports: [PrismaModule],
  providers: [HistoryService, InferenceClient, AnalysisService, WorkerService],
})
export class AnalysisModule {}
