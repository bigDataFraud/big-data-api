import { BadRequestException, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { PrismaService } from '../../shared/prisma/prisma.service';
import type { Actor } from '../auth/auth';
import type {
  createClientSchema,
  PageQuery,
  ruleSchema,
  userUpdateSchema,
} from '../common/schemas';
import { dayRange } from '../common/time';
import type { Prisma } from '../../generated/prisma/client';

@Injectable()
export class AdminService {
  constructor(private readonly db: PrismaService) {}
  async users(q: PageQuery) {
    const where = q.buscar
      ? { email: { contains: q.buscar, mode: 'insensitive' as const } }
      : {};
    const [items, total] = await this.db.$transaction([
      this.db.usuario.findMany({
        where,
        select: {
          id: true,
          email: true,
          rol: true,
          activo: true,
          clienteId: true,
          creadoEn: true,
        },
        orderBy: { email: 'asc' },
        skip: (q.page - 1) * q.limit,
        take: q.limit,
      }),
      this.db.usuario.count({ where }),
    ]);
    return { items, total, page: q.page, limit: q.limit };
  }
  async clients(q: PageQuery) {
    const where = q.buscar
      ? { nombre: { contains: q.buscar, mode: 'insensitive' as const } }
      : {};
    const [items, total] = await this.db.$transaction([
      this.db.cliente.findMany({
        where,
        select: {
          id: true,
          nombre: true,
          apellido: true,
          lat: true,
          long: true,
        },
        orderBy: { id: 'asc' },
        skip: (q.page - 1) * q.limit,
        take: q.limit,
      }),
      this.db.cliente.count({ where }),
    ]);
    return { items, total, page: q.page, limit: q.limit };
  }
  async createClient(actor: Actor, body: z.infer<typeof createClientSchema>) {
    return this.db.$transaction(async (tx) => {
      const client = await tx.cliente.create({
        data: {
          ...body,
          fechaNacimiento: new Date(`${body.fechaNacimiento}T00:00:00.000Z`),
        },
        select: {
          id: true,
          nombre: true,
          apellido: true,
          lat: true,
          long: true,
        },
      });
      await tx.auditoria.create({
        data: {
          actorId: actor.id,
          accion: 'cliente.creacion',
          elemento: client.id,
          detalles: {},
        },
      });
      return client;
    });
  }
  async updateUser(
    actor: Actor,
    id: string,
    body: z.infer<typeof userUpdateSchema>,
  ) {
    if (
      id === actor.id &&
      (body.activo === false || (body.rol && body.rol !== 'ADMINISTRADOR'))
    ) {
      throw new BadRequestException(
        'No puede desactivar ni degradar su propia cuenta',
      );
    }
    return this.db.$transaction(async (tx) => {
      const current = await tx.usuario.findUniqueOrThrow({ where: { id } });
      const rol = body.rol ?? current.rol;
      if (rol !== 'USUARIO_FINAL' && body.clienteId)
        throw new BadRequestException(
          'Solo un usuario final puede asociarse a un cliente',
        );
      if (body.clienteId) {
        const client = await tx.cliente.findUnique({
          where: { id: body.clienteId },
        });
        if (!client) throw new BadRequestException('Cliente inexistente');
      }
      const user = await tx.usuario.update({
        where: { id },
        data: {
          ...body,
          ...(rol !== 'USUARIO_FINAL' ? { clienteId: null } : {}),
        },
      });
      await tx.auditoria.create({
        data: {
          actorId: actor.id,
          accion: 'usuario.actualizacion',
          elemento: id,
          detalles: body,
        },
      });
      return {
        id: user.id,
        email: user.email,
        rol: user.rol,
        activo: user.activo,
        clienteId: user.clienteId,
      };
    });
  }
  rules() {
    return this.db.regla.findMany({ orderBy: { id: 'asc' } });
  }
  async saveRule(actor: Actor, body: z.infer<typeof ruleSchema>, id?: string) {
    return this.db.$transaction(async (tx) => {
      const rule = id
        ? await tx.regla.update({ where: { id }, data: body })
        : await tx.regla.create({ data: body });
      await tx.auditoria.create({
        data: {
          actorId: actor.id,
          accion: 'regla.configuracion',
          elemento: rule.id,
          detalles: body,
        },
      });
      return rule;
    });
  }
  async threshold() {
    return (
      (await this.db.configuracion.findUnique({ where: { id: 1 } })) ?? {
        id: 1,
        umbral: 0.5,
      }
    );
  }
  async setThreshold(actor: Actor, umbral: number) {
    return this.db.$transaction(async (tx) => {
      const config = await tx.configuracion.upsert({
        where: { id: 1 },
        create: { id: 1, umbral },
        update: { umbral },
      });
      await tx.auditoria.create({
        data: {
          actorId: actor.id,
          accion: 'umbral.configuracion',
          elemento: 'configuracion:1',
          detalles: { umbral },
        },
      });
      return config;
    });
  }
  models() {
    return this.db.versionModelo.findMany({ orderBy: { creadoEn: 'desc' } });
  }
  async activate(actor: Actor, version: string) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(8675309)`;
      await tx.versionModelo.updateMany({
        where: { activa: true },
        data: { activa: false },
      });
      const model = await tx.versionModelo.upsert({
        where: { version },
        create: { version, activa: true },
        update: { activa: true },
      });
      await tx.auditoria.create({
        data: {
          actorId: actor.id,
          accion: 'modelo.activacion',
          elemento: version,
        },
      });
      return model;
    });
  }
  async audit(q: PageQuery) {
    const where = {
      fecha: dayRange(q.desde, q.hasta),
      elemento: q.buscar ? { contains: q.buscar } : undefined,
    };
    const [items, total] = await this.db.$transaction([
      this.db.auditoria.findMany({
        where,
        orderBy: [{ fecha: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.limit,
        take: q.limit,
      }),
      this.db.auditoria.count({ where }),
    ]);
    // actorId is intentionally exposed only on this admin-only endpoint.
    return {
      items: items.map(({ actorId, ...row }) => ({ ...row, actor: actorId })),
      total,
      page: q.page,
      limit: q.limit,
    };
  }
  async metrics(q: PageQuery) {
    const where: Prisma.TransaccionWhereInput = {
      fechaHora: dayRange(q.desde, q.hasta),
    };
    const [total, states, results, cases, amount] = await this.db.$transaction([
      this.db.transaccion.count({ where }),
      this.db.transaccion.groupBy({
        by: ['estadoAnalisis'],
        where,
        _count: true,
      }),
      this.db.prediccion.groupBy({
        by: ['resultado'],
        where: { transaccion: where },
        _count: true,
      }),
      this.db.caso.groupBy({
        by: ['estado', 'resolucion'],
        where: { transaccion: where },
        _count: true,
      }),
      this.db.transaccion.aggregate({ where, _sum: { monto: true } }),
    ]);
    return {
      zonaHoraria: 'America/Bogota',
      total,
      estados: states,
      resultados: results,
      casos: cases,
      montoTotalCOP: amount._sum.monto ?? '0.00',
    };
  }
}
