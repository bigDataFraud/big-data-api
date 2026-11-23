import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../shared/prisma/prisma.service';
import type { Actor } from '../auth/auth';
import type { PageQuery } from '../common/schemas';
import { dayRange } from '../common/time';

@Injectable()
export class CasesService {
  constructor(private readonly db: PrismaService) {}
  async list(q: PageQuery) {
    const where = {
      estado: 'Abierto',
      transaccion: {
        fechaHora: dayRange(q.desde, q.hasta),
        id: q.buscar ? { contains: q.buscar } : undefined,
      },
    };
    const [items, total] = await this.db.$transaction([
      this.db.caso.findMany({
        where,
        include: {
          transaccion: { include: { prediccion: true, comercio: true } },
        },
        orderBy: [
          {
            transaccion: {
              prediccion: { puntajeRiesgo: { sort: 'desc', nulls: 'first' } },
            },
          },
          { id: 'asc' },
        ],
        skip: (q.page - 1) * q.limit,
        take: q.limit,
      }),
      this.db.caso.count({ where }),
    ]);
    return { items, total, page: q.page, limit: q.limit };
  }
  async detail(id: string) {
    const item = await this.db.caso.findUnique({
      where: { id },
      include: {
        transaccion: {
          include: {
            prediccion: true,
            comercio: true,
            cliente: { select: { id: true, lat: true, long: true } },
          },
        },
      },
    });
    if (!item) throw new NotFoundException('Caso no encontrado');
    return item;
  }
  async close(
    actor: Actor,
    id: string,
    body: { resolucion: string; comentario: string },
  ) {
    await this.detail(id);
    return this.db.$transaction(async (tx) => {
      const updated = await tx.caso.updateMany({
        where: { id, estado: 'Abierto' },
        data: {
          estado: 'Cerrado',
          resolucion: body.resolucion,
          comentario: body.comentario,
          operadorId: actor.id,
          revisadoEn: new Date(),
        },
      });
      if (!updated.count)
        throw new ConflictException('El caso ya está cerrado');
      await tx.auditoria.create({
        data: {
          actorId: actor.id,
          accion: 'caso.cierre',
          elemento: id,
          detalles: { resolucion: body.resolucion },
        },
      });
      return tx.caso.findUniqueOrThrow({ where: { id } });
    });
  }
}
