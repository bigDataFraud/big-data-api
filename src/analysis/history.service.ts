import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../shared/prisma/prisma.service';
import { categoryAliases } from '../common/categories';

export interface HistoryFeatures {
  monto_promedio_30d: number;
  monto_promedio_categoria: number;
  primera_vez_categoria: boolean;
  segundos_desde_ultima: number;
}
@Injectable()
export class HistoryService {
  constructor(private readonly db: PrismaService) {}
  async features(t: {
    id: string;
    clienteId: string;
    fechaHora: Date;
    categoria: string;
    monto: { toString(): string };
  }): Promise<HistoryFeatures> {
    const where = {
      clienteId: t.clienteId,
      id: { not: t.id },
      fechaHora: { lt: t.fechaHora },
    };
    const [recent, category, last] = await this.db.$transaction(
      [
        this.db.transaccion.aggregate({
          where: {
            ...where,
            fechaHora: {
              gte: new Date(t.fechaHora.getTime() - 30 * 86400000),
              lt: t.fechaHora,
            },
          },
          _avg: { monto: true },
        }),
        this.db.transaccion.aggregate({
          where: { ...where, categoria: { in: categoryAliases(t.categoria) } },
          _avg: { monto: true },
          _count: true,
        }),
        this.db.transaccion.findFirst({
          where,
          orderBy: { fechaHora: 'desc' },
          select: { fechaHora: true },
        }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return {
      monto_promedio_30d: recent._avg.monto
        ? Number(recent._avg.monto)
        : Number(t.monto),
      monto_promedio_categoria: category._avg.monto
        ? Number(category._avg.monto)
        : Number(t.monto),
      primera_vez_categoria: category._count === 0,
      segundos_desde_ultima: last
        ? (t.fechaHora.getTime() - last.fechaHora.getTime()) / 1000
        : 2592000,
    };
  }
}
