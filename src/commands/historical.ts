import { createReadStream } from 'node:fs';
import { createHash, createHmac } from 'node:crypto';
import { parse } from 'csv-parse';
import { z } from 'zod';
import { PrismaService } from '../../shared/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { canal, categoriaSchema, montoSchema } from '../common/schemas';
import { colombia, parseDate } from '../common/time';
import { categoryCode } from '../common/categories';

const numeric = z.string().transform(Number).pipe(z.number().finite());
const rowSchema = z.object({
  trans_num: z.string().min(1).max(200),
  cc_num: z.string().regex(/^\d+$/),
  trans_date_trans_time: z.string(),
  amt: numeric.pipe(montoSchema),
  category: categoriaSchema,
  first: z.string(),
  last: z.string(),
  gender: z.enum(['M', 'F']),
  job: z.string(),
  dob: z.iso.date(),
  city: z.string(),
  state: z.string(),
  lat: numeric.pipe(z.number().min(-90).max(90)),
  long: numeric.pipe(z.number().min(-180).max(180)),
  merchant: z.string().min(1),
  merch_lat: numeric.pipe(z.number().min(-90).max(90)),
  merch_long: numeric.pipe(z.number().min(-180).max(180)),
  is_fraud: z.enum(['0', '1']),
});
async function* rows(path: string) {
  const parser = createReadStream(path).pipe(
    parse({
      columns: true,
      bom: true,
      skip_empty_lines: true,
      max_record_size: 65536,
    }),
  );
  for await (const row of parser) yield rowSchema.parse(row);
}
export function shiftDays(latest: Date, now: Date) {
  const today = colombia(now).slice(0, 10);
  const latestDay = colombia(latest).slice(0, 10);
  return Math.round(
    (Date.parse(`${today}T00:00:00-05:00`) -
      Date.parse(`${latestDay}T00:00:00-05:00`)) /
      86400000,
  );
}
async function main() {
  const path = process.argv[2];
  if (!path) throw new Error('Falta ruta del CSV');
  const secret = z.string().min(32).parse(process.env.DATASET_HMAC_KEY);
  const hash = createHash('sha256');
  for await (const buffer of createReadStream(path))
    hash.update(buffer as Buffer);
  const fileHash = hash.digest('hex');
  let latest = new Date(0);
  let total = 0;
  // Validate the complete input before any write. Dates without offset: Colombia (unverified assumption).
  for await (const row of rows(path)) {
    const date = parseDate(row.trans_date_trans_time.replace(' ', 'T'), true);
    if (date > latest) latest = date;
    total++;
  }
  if (!total) throw new Error('Dataset vacío');
  const db = new PrismaService();
  try {
    const existing = await db.importacion.findUnique({
      where: { archivoHash: fileHash },
    });
    const days = existing?.desplazamientoDias ?? shiftDays(latest, new Date());
    if (new Date(latest.getTime() + days * 86400000) > new Date()) {
      throw new Error(
        'La hora máxima desplazada aún es futura hoy en Colombia; ejecute la carga después de esa hora',
      );
    }
    const job =
      existing ??
      (await db.importacion.create({
        data: {
          archivoHash: fileHash,
          tipo: 'historico',
          actorId: 'sistema:historico',
          total,
          desplazamientoDias: days,
        },
      }));
    if (job.estado === 'completada') {
      console.log('Histórico ya importado');
      return;
    }
    let line = 1;
    for await (const row of rows(path)) {
      line++;
      const clientKey = createHmac('sha256', secret)
        .update(row.cc_num)
        .digest('hex');
      const merchantKey = createHash('sha256')
        .update(
          JSON.stringify([
            row.merchant,
            categoryCode(row.category),
            row.merch_lat,
            row.merch_long,
          ]),
        )
        .digest('hex');
      const fechaHora = new Date(
        parseDate(row.trans_date_trans_time.replace(' ', 'T'), true).getTime() +
          days * 86400000,
      );
      await db.$transaction(async (tx) => {
        const already = await tx.transaccion.findUnique({
          where: {
            origen_idOrigen: { origen: 'dataset', idOrigen: row.trans_num },
          },
        });
        if (already) return;
        const client = await tx.cliente.upsert({
          where: { datasetKey: clientKey },
          update: {},
          create: {
            datasetKey: clientKey,
            nombre: row.first,
            apellido: row.last,
            genero: row.gender,
            ocupacion: row.job,
            fechaNacimiento: new Date(`${row.dob}T00:00:00Z`),
            ciudad: row.city,
            estado: row.state,
            lat: row.lat,
            long: row.long,
          },
        });
        const merchant = await tx.comercio.upsert({
          where: { datasetKey: merchantKey },
          update: {},
          create: {
            datasetKey: merchantKey,
            nombre: row.merchant,
            categoria: row.category,
            lat: row.merch_lat,
            long: row.merch_long,
          },
        });
        const t = await tx.transaccion.create({
          data: {
            clienteId: client.id,
            comercioId: merchant.id,
            monto: new Prisma.Decimal(row.amt),
            fechaHora,
            categoria: row.category,
            canal: canal(row.category),
            origen: 'dataset',
            idOrigen: row.trans_num,
            etiquetaDataset: row.is_fraud === '1',
            solicitarAnalisis: false,
            importacionId: job.id,
            filaImportacion: line,
          },
        });
        await tx.importacion.update({
          where: { id: job.id },
          data: { procesadas: { increment: 1 } },
        });
        await tx.auditoria.create({
          data: {
            actorId: 'sistema:historico',
            accion: 'historico.creacion',
            elemento: t.id,
            detalles: { importacion: job.id },
          },
        });
      });
    }
    await db.$transaction(async (tx) => {
      await tx.importacion.update({
        where: { id: job.id },
        data: { estado: 'completada' },
      });
      await tx.auditoria.create({
        data: {
          actorId: 'sistema:historico',
          accion: 'historico.importacion',
          elemento: job.id,
          detalles: { dias: days, total },
        },
      });
    });
    console.log('Carga histórica completada');
  } finally {
    await db.$disconnect();
  }
}
// Never print parser errors: they may contain an entire CSV row (including cc_num).
if (require.main === module)
  void main().catch(() => {
    console.error(
      'Carga histórica fallida. Revise formato, fechas, clave estable y conexión; vuelva a ejecutar el mismo archivo. No se registran filas originales.',
    );
    process.exitCode = 1;
  });
