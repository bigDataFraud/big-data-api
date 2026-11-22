import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../shared/prisma/prisma.service';
import { AnalysisService } from './analysis.service';
import { envs } from '../config/envs';

@Injectable()
export class WorkerService {
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private running?: Promise<void>;
  private readonly logger = new Logger(WorkerService.name);
  constructor(
    private readonly db: PrismaService,
    private readonly analysis: AnalysisService,
  ) {}
  onApplicationBootstrap() {
    if (envs.workerEnabled) this.schedule();
  }
  private schedule() {
    this.timer = setTimeout(() => {
      this.running = this.tick()
        .catch(() => {
          this.logger.error('Worker: fallo recuperable de base de datos');
        })
        .finally(() => {
          if (!this.stopped) this.schedule();
        });
    }, 500);
    this.timer.unref();
  }
  async tick() {
    const pending = await this.db.transaccion.findMany({
      where: {
        estadoAnalisis: 'pendiente',
        solicitarAnalisis: true,
        cliente: {
          OR: [{ leaseUntil: null }, { leaseUntil: { lt: new Date() } }],
        },
      },
      orderBy: [{ fechaHora: 'asc' }, { id: 'asc' }],
      take: 200,
      select: { id: true, clienteId: true },
    });
    const clients = new Set<string>();
    const candidates = pending
      .filter((t) => {
        if (clients.has(t.clienteId)) return false;
        clients.add(t.clienteId);
        return true;
      })
      .slice(0, envs.workerConcurrency);
    await Promise.all(candidates.map((t) => this.analysis.analyze(t.id)));
    const imports = await this.db.importacion.findMany({
      where: { estado: 'pendiente', tipo: 'app' },
      take: 100,
    });
    for (const job of imports) {
      const pendingCount = await this.db.transaccion.count({
        where: { importacionId: job.id, estadoAnalisis: 'pendiente' },
      });
      const processed = job.total - job.rechazadas - pendingCount;
      await this.db.importacion.update({
        where: { id: job.id },
        data: {
          procesadas: processed,
          estado: pendingCount === 0 ? 'completada' : 'pendiente',
        },
      });
    }
  }
  async beforeApplicationShutdown() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
  }
}
