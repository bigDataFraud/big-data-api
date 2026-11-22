import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { parse } from 'csv-parse/sync';
import { z } from 'zod';
import { PrismaService } from '../../shared/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import type { Actor } from '../auth/auth';
import { requireClient } from './transactions.service';
import { canal, categoriaSchema, montoSchema } from '../common/schemas';
import { parseDate } from '../common/time';

const columns = [
  'cliente_id',
  'comercio_id',
  'fecha_hora',
  'monto',
  'categoria',
];
const rowSchema = z.strictObject({
  cliente_id: z.uuid(),
  comercio_id: z.uuid(),
  fecha_hora: z.string(),
  monto: z
    .string()
    .regex(/^\d+(?:\.\d{1,2})?$/)
    .transform(Number)
    .pipe(montoSchema),
  categoria: categoriaSchema,
});
export function parseAppCsv(buffer: Buffer) {
  let records: string[][];
  try {
    records = parse(buffer, {
      bom: true,
      skip_empty_lines: true,
      trim: true,
      max_record_size: 4096,
    }) as string[][];
  } catch {
    throw new BadRequestException(
      'CSV inválido: estructura, comillas o columnas inconsistentes',
    );
  }
  const header = records.shift();
  if (
    !header ||
    header.length !== 5 ||
    new Set(header).size !== 5 ||
    !columns.every((c) => header.includes(c))
  ) {
    throw new BadRequestException(
      `Columnas requeridas exactas: ${columns.join(',')}`,
    );
  }
  if (records.length > 10000 || records.length === 0)
    throw new BadRequestException('CSV: entre 1 y 10000 filas');
  return records.map((r, index) => ({
    fila: index + 2,
    data: Object.fromEntries(header.map((h, i) => [h, r[i]])),
  }));
}
@Injectable()
export class ImportService {
  constructor(private readonly db: PrismaService) {}
  async create(actor: Actor, buffer?: Buffer) {
    const clienteId = requireClient(actor);
    if (!buffer)
      throw new BadRequestException('Falta archivo multipart: archivo');
    const rows = parseAppCsv(buffer);
    const merchantIds = [
      ...new Set(
        rows
          .map((r) => r.data.comercio_id)
          .filter((v) => z.uuid().safeParse(v).success),
      ),
    ];
    const merchants = await this.db.comercio.findMany({
      where: { id: { in: merchantIds } },
      select: { id: true, categoria: true },
    });
    const map = new Map(
      merchants.map((m) => {
        const category = categoriaSchema.safeParse(m.categoria);
        return [m.id, category.success ? category.data : undefined];
      }),
    );
    const errors: { fila: number; campo: string; motivo: string }[] = [];
    const valid: {
      fila: number;
      comercioId: string;
      monto: number;
      fechaHora: Date;
      categoria: string;
    }[] = [];
    for (const row of rows) {
      const parsed = rowSchema.safeParse(row.data);
      if (!parsed.success) {
        errors.push({
          fila: row.fila,
          campo: parsed.error.issues[0].path.join('.'),
          motivo: 'Valor inválido',
        });
        continue;
      }
      const d = parsed.data;
      if (d.cliente_id !== clienteId) {
        errors.push({
          fila: row.fila,
          campo: 'cliente_id',
          motivo: 'Cliente no autorizado',
        });
        continue;
      }
      if (!map.has(d.comercio_id) || map.get(d.comercio_id) !== d.categoria) {
        errors.push({
          fila: row.fila,
          campo: 'comercio_id',
          motivo: 'Comercio inexistente o categoría no coincidente',
        });
        continue;
      }
      try {
        valid.push({
          fila: row.fila,
          comercioId: d.comercio_id,
          monto: d.monto,
          fechaHora: parseDate(d.fecha_hora),
          categoria: d.categoria,
        });
      } catch {
        errors.push({
          fila: row.fila,
          campo: 'fecha_hora',
          motivo: 'Fecha inválida o futura',
        });
      }
    }
    valid.sort(
      (a, b) =>
        a.fechaHora.getTime() - b.fechaHora.getTime() || a.fila - b.fila,
    );
    // Persist the complete work set before returning; no inference runs in this request.
    return this.db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM usuarios WHERE id = ${actor.id}::uuid FOR UPDATE`;
        const user = await tx.usuario.findUniqueOrThrow({
          where: { id: actor.id },
        });
        if (user.clienteId !== clienteId)
          throw new ConflictException('La asociación de cliente cambió');
        const job = await tx.importacion.create({
          data: {
            actorId: actor.id,
            total: rows.length,
            rechazadas: errors.length,
            errores: errors,
            estado: valid.length ? 'pendiente' : 'completada',
          },
        });
        // Bounded statements avoid PostgreSQL's bind-parameter limit.
        for (let i = 0; i < valid.length; i += 500) {
          await tx.transaccion.createMany({
            data: valid.slice(i, i + 500).map((d) => ({
              clienteId,
              comercioId: d.comercioId,
              monto: new Prisma.Decimal(d.monto),
              fechaHora: d.fechaHora,
              categoria: d.categoria,
              canal: canal(d.categoria),
              origen: 'csv',
              actorId: actor.id,
              importacionId: job.id,
              filaImportacion: d.fila,
            })),
          });
        }
        await tx.auditoria.create({
          data: {
            actorId: actor.id,
            accion: 'transaccion.importacion',
            elemento: job.id,
            detalles: {
              total: rows.length,
              aceptadas: valid.length,
              rechazadas: errors.length,
            },
          },
        });
        return {
          id: job.id,
          estado: job.estado,
          total: job.total,
          aceptadas: valid.length,
          rechazadas: errors.length,
          errores: errors,
        };
      },
      { timeout: 60000 },
    );
  }
  async detail(actor: Actor, id: string) {
    const job = await this.db.importacion.findFirst({
      where: {
        id,
        actorId: actor.id,
        tipo: 'app',
        transacciones: { every: { clienteId: requireClient(actor) } },
      },
    });
    if (!job) throw new NotFoundException('Importación no encontrada');
    const counts = await this.db.transaccion.groupBy({
      by: ['estadoAnalisis'],
      where: { importacionId: id },
      _count: true,
    });
    const results = Object.fromEntries(
      counts.map((c) => [c.estadoAnalisis, c._count]),
    );
    return {
      ...job,
      procesadas: (results.analizada ?? 0) + (results.error ?? 0),
      estado: (results.pendiente ?? 0) ? 'pendiente' : 'completada',
      resultados: results,
    };
  }
  async rows(actor: Actor, id: string, page: number, limit: number) {
    await this.detail(actor, id);
    const [items, total] = await this.db.$transaction([
      this.db.transaccion.findMany({
        where: { importacionId: id, clienteId: requireClient(actor) },
        select: {
          id: true,
          filaImportacion: true,
          estadoAnalisis: true,
          errorAnalisis: true,
          prediccion: { select: { resultado: true } },
        },
        orderBy: { filaImportacion: 'asc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.db.transaccion.count({
        where: { importacionId: id, clienteId: requireClient(actor) },
      }),
    ]);
    return { items, total, page, limit };
  }
}
