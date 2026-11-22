import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../shared/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import type { Actor } from '../auth/auth';
import { canal, categoriaSchema } from '../common/schemas';
import type { PageQuery, manualSchema } from '../common/schemas';
import type { z } from 'zod';
import { dayRange } from '../common/time';

export const transactionInclude = {
  prediccion: true,
  caso: true,
  comercio: true,
} as const;
export function requireClient(actor: Actor) {
  if (!actor.clienteId)
    throw new BadRequestException(
      'CLIENTE_NO_ASOCIADO: contacte al administrador',
    );
  return actor.clienteId;
}
export function ownerWhere(actor: Actor) {
  return { clienteId: requireClient(actor) };
}

@Injectable()
export class TransactionsService {
  constructor(private readonly db: PrismaService) {}
  async create(actor: Actor, body: z.infer<typeof manualSchema>) {
    const clienteId = requireClient(actor);
    const comercio = await this.db.comercio.findUnique({
      where: { id: body.comercioId },
    });
    if (!comercio) throw new NotFoundException('Comercio no encontrado');
    const category = categoriaSchema.safeParse(comercio.categoria);
    if (!category.success)
      throw new BadRequestException('Categoría del comercio no permitida');
    return this.db.$transaction(async (tx) => {
      // Lock association against concurrent administrative reassignment.
      await tx.$queryRaw`SELECT id FROM usuarios WHERE id = ${actor.id}::uuid FOR UPDATE`;
      const user = await tx.usuario.findUniqueOrThrow({
        where: { id: actor.id },
      });
      if (user.clienteId !== clienteId)
        throw new ConflictException(
          'La asociación de cliente cambió; actualice el perfil',
        );
      const t = await tx.transaccion.create({
        data: {
          clienteId,
          comercioId: comercio.id,
          monto: new Prisma.Decimal(body.monto),
          fechaHora: new Date(),
          categoria: category.data,
          canal: body.canal ?? canal(category.data),
          origen: 'manual',
          actorId: actor.id,
        },
        include: transactionInclude,
      });
      await tx.auditoria.create({
        data: {
          actorId: actor.id,
          accion: 'transaccion.creacion',
          elemento: t.id,
        },
      });
      return t;
    });
  }
  async list(actor: Actor, q: PageQuery) {
    const where: Prisma.TransaccionWhereInput = {
      ...ownerWhere(actor),
      id: q.buscar ? { contains: q.buscar, mode: 'insensitive' } : undefined,
      estadoAnalisis: q.estado,
      prediccion: q.resultado ? { resultado: q.resultado } : undefined,
      fechaHora: dayRange(q.desde, q.hasta),
    };
    const [items, total] = await this.db.$transaction([
      this.db.transaccion.findMany({
        where,
        include: transactionInclude,
        orderBy: [{ fechaHora: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.limit,
        take: q.limit,
      }),
      this.db.transaccion.count({ where }),
    ]);
    return { items, total, page: q.page, limit: q.limit };
  }
  async detail(actor: Actor, id: string) {
    const t = await this.db.transaccion.findFirst({
      where: { id, ...ownerWhere(actor) },
      include: transactionInclude,
    });
    if (!t) throw new NotFoundException('Transacción no encontrada');
    return t;
  }
  async retry(actor: Actor, id: string) {
    await this.detail(actor, id);
    return this.db.$transaction(async (tx) => {
      const result = await tx.transaccion.updateMany({
        where: {
          id,
          ...ownerWhere(actor),
          estadoAnalisis: 'error',
          prediccion: null,
        },
        data: {
          estadoAnalisis: 'pendiente',
          solicitarAnalisis: true,
          errorAnalisis: null,
          intentoToken: null,
          actorId: actor.id,
        },
      });
      if (!result.count)
        throw new ConflictException(
          'Solo se reanalizan transacciones en error sin predicción',
        );
      await tx.auditoria.create({
        data: {
          actorId: actor.id,
          accion: 'transaccion.reanalisis',
          elemento: id,
        },
      });
      return { id, estadoAnalisis: 'pendiente' };
    });
  }
  async merchants(q: PageQuery) {
    const where = q.buscar
      ? { nombre: { contains: q.buscar, mode: 'insensitive' as const } }
      : {};
    const [items, total] = await this.db.$transaction([
      this.db.comercio.findMany({
        where,
        skip: (q.page - 1) * q.limit,
        take: q.limit,
        orderBy: { nombre: 'asc' },
      }),
      this.db.comercio.count({ where }),
    ]);
    return { items, total, page: q.page, limit: q.limit };
  }
}
