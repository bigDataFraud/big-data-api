import { TransactionsService, ownerWhere } from './transactions.service';
import { ImportService } from './import.service';
import type { PrismaService } from '../../shared/prisma/prisma.service';
import type { Actor } from '../auth/auth';
import { paginationSchema, canalSchema } from '../common/schemas';
import { present } from '../common/presentation';

describe('Propiedad de recursos e importaciones', () => {
  const actor: Actor = {
    id: 'a',
    email: 'a@example.com',
    rol: 'USUARIO_FINAL',
    clienteId: '00000000-0000-4000-8000-000000000001',
  };
  it('sin asociación devuelve error claro', () => {
    expect(() => ownerWhere({ ...actor, clienteId: null })).toThrow(
      'CLIENTE_NO_ASOCIADO',
    );
  });
  it('detalle y listado consultan siempre el cliente de la sesión', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const findMany = jest.fn().mockResolvedValue([]);
    const db = {
      transaccion: {
        findFirst,
        findMany,
        count: jest.fn().mockResolvedValue(0),
      },
      $transaction: (p: Promise<unknown>[]) => Promise.all(p),
    };
    const service = new TransactionsService(db as unknown as PrismaService);
    await expect(service.detail(actor, 'TX-otro')).rejects.toThrow(
      'Transacción no encontrada',
    );
    expect(findFirst.mock.calls[0][0].where).toEqual({
      id: 'TX-otro',
      clienteId: actor.clienteId,
    });
    await service.list(actor, paginationSchema.parse({}));
    expect(findMany.mock.calls[0][0].where.clienteId).toBe(actor.clienteId);
  });
  it.each(['shopping_net', 'compras en línea'])(
    'manual acepta comercio con categoría %s y normaliza a español',
    async (categoria) => {
      jest.useFakeTimers().setSystemTime(new Date('2026-11-22T04:59:59Z'));
      try {
        const create = jest.fn().mockImplementation(({ data }) => ({
          id: 'TX-0000001',
          estadoAnalisis: 'pendiente',
          ...data,
        }));
        const db = {
          comercio: {
            findUnique: jest
              .fn()
              .mockResolvedValue({ id: 'comercio', categoria }),
          },
          usuario: {
            findUniqueOrThrow: jest
              .fn()
              .mockResolvedValue({ clienteId: actor.clienteId }),
          },
          transaccion: { create },
          auditoria: { create: jest.fn() },
          $queryRaw: jest.fn(),
          $transaction: (fn: (tx: unknown) => unknown) => fn(db),
        };
        const result = await new TransactionsService(
          db as unknown as PrismaService,
        ).create(actor, { monto: 245.8, comercioId: 'comercio' });
        expect(present(result)).toMatchObject({
          clienteId: actor.clienteId,
          categoria: 'compras en línea',
          canal: 'en_linea',
          fechaHora: '2026-11-21T23:59:59.000-05:00',
          monto: '245.80',
          estadoAnalisis: 'pendiente',
        });
      } finally {
        jest.useRealTimers();
      }
    },
  );
  it.each(canalSchema.options)(
    'guarda canal elegido %s sin derivarlo del comercio',
    async (channel) => {
      const create = jest
        .fn()
        .mockImplementation(({ data }) => ({ id: 'TX-1', ...data }));
      const db = {
        comercio: {
          findUnique: jest
            .fn()
            .mockResolvedValue({ id: 'comercio', categoria: 'shopping_net' }),
        },
        usuario: {
          findUniqueOrThrow: jest
            .fn()
            .mockResolvedValue({ clienteId: actor.clienteId }),
        },
        transaccion: { create },
        auditoria: { create: jest.fn() },
        $queryRaw: jest.fn(),
        $transaction: (fn: (tx: unknown) => unknown) => fn(db),
      };
      const result = await new TransactionsService(
        db as unknown as PrismaService,
      ).create(actor, {
        monto: 10,
        comercioId: 'comercio',
        canal: channel,
      });
      expect(result.canal).toBe(channel);
      expect(create.mock.calls[0][0].data).toMatchObject({
        canal: channel,
        categoria: 'compras en línea',
        clienteId: actor.clienteId,
      });
    },
  );
  it('reintentos concurrentes: solo cambia error → pendiente una vez', async () => {
    let state = 'error';
    const updateMany = jest.fn().mockImplementation(() => {
      if (state !== 'error') return { count: 0 };
      state = 'pendiente';
      return { count: 1 };
    });
    const audit = jest.fn();
    const db = {
      transaccion: {
        findFirst: jest.fn().mockResolvedValue({ id: 'TX-1' }),
        updateMany,
      },
      auditoria: { create: audit },
      $transaction: (fn: (tx: unknown) => unknown) => fn(db),
    };
    const service = new TransactionsService(db as unknown as PrismaService);
    const results = await Promise.allSettled([
      service.retry(actor, 'TX-1'),
      service.retry(actor, 'TX-1'),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(audit).toHaveBeenCalledTimes(1);
  });
  it.each([
    ['hogar', 'home'],
    ['home', 'hogar'],
  ])(
    'CSV compara comercio %s con fila %s y rechaza datos inválidos',
    async (merchantCategory, rowCategory) => {
      const merchant = '00000000-0000-4000-8000-000000000002';
      const createMany = jest.fn();
      const jobCreate = jest
        .fn()
        .mockImplementation(({ data }) => ({ id: 'job', ...data }));
      const db = {
        comercio: {
          findMany: jest
            .fn()
            .mockResolvedValue([{ id: merchant, categoria: merchantCategory }]),
        },
        usuario: {
          findUniqueOrThrow: jest
            .fn()
            .mockResolvedValue({ clienteId: actor.clienteId }),
        },
        importacion: { create: jobCreate },
        transaccion: { createMany },
        auditoria: { create: jest.fn() },
        $queryRaw: jest.fn(),
        $transaction: (fn: (tx: unknown) => unknown) => fn(db),
      };
      const csv = `cliente_id,comercio_id,fecha_hora,monto,categoria
00000000-0000-4000-8000-000000000099,${merchant},2020-01-01T00:00:00,1,${rowCategory}
${actor.clienteId},${merchant},2999-01-01T00:00:00,1,${rowCategory}
${actor.clienteId},${merchant},2020-01-01T00:00:00,0,${rowCategory}
${actor.clienteId},${merchant},2020-01-01T00:00:00,1,travel
${actor.clienteId},${merchant},2020-01-01T00:00:00,1,${rowCategory}`;
      const result = await new ImportService(
        db as unknown as PrismaService,
      ).create(actor, Buffer.from(csv));
      expect(result.rechazadas).toBe(4);
      expect(result.aceptadas).toBe(1);
      expect(result.errores.map((r) => r.fila)).toEqual([2, 3, 4, 5]);
      expect(createMany.mock.calls[0][0].data[0].fechaHora.toISOString()).toBe(
        '2020-01-01T05:00:00.000Z',
      );
      expect(createMany.mock.calls[0][0].data[0]).toMatchObject({
        categoria: 'hogar',
        canal: 'otro',
      });
    },
  );
});
