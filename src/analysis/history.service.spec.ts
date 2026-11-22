import { HistoryService } from './history.service';
import type { PrismaService } from '../../shared/prisma/prisma.service';

describe('HistoryService', () => {
  const t = {
    id: 'TX-1',
    clienteId: 'c',
    fechaHora: new Date('2026-01-31T10:00:00Z'),
    categoria: 'home',
    monto: '100',
  };
  function fake(
    recent: number | null,
    category: number | null,
    count: number,
    last: Date | null,
  ) {
    const aggregate = jest
      .fn()
      .mockReturnValueOnce({ _avg: { monto: recent } })
      .mockReturnValueOnce({ _avg: { monto: category }, _count: count });
    const findFirst = jest
      .fn()
      .mockReturnValue(last ? { fechaHora: last } : null);
    const db = {
      transaccion: { aggregate, findFirst },
      $transaction: (v: unknown[]) => Promise.resolve(v),
    };
    return {
      service: new HistoryService(db as unknown as PrismaService),
      aggregate,
      findFirst,
    };
  }
  it('sin historial usa monto actual y 2592000 segundos', async () => {
    const { service } = fake(null, null, 0, null);
    expect(await service.features(t)).toEqual({
      monto_promedio_30d: 100,
      monto_promedio_categoria: 100,
      primera_vez_categoria: true,
      segundos_desde_ultima: 2592000,
    });
  });
  it('evalúa categoría y ventana por separado; usa históricos sin exigir predicción', async () => {
    const { service, aggregate, findFirst } = fake(
      null,
      45.123,
      1,
      new Date('2026-01-31T09:59:00Z'),
    );
    expect(await service.features(t)).toEqual({
      monto_promedio_30d: 100,
      monto_promedio_categoria: 45.123,
      primera_vez_categoria: false,
      segundos_desde_ultima: 60,
    });
    expect(aggregate.mock.calls[0][0].where.fechaHora).toEqual({
      gte: new Date('2026-01-01T10:00:00Z'),
      lt: t.fechaHora,
    });
    expect(aggregate.mock.calls[1][0].where).toEqual({
      clienteId: 'c',
      id: { not: 'TX-1' },
      fechaHora: { lt: t.fechaHora },
      categoria: { in: ['hogar', 'home'] },
    });
    expect(findFirst.mock.calls[0][0].where.fechaHora).toEqual({
      lt: t.fechaHora,
    });
    expect(aggregate.mock.calls[0][0].where.prediccion).toBeUndefined();
  });
  it('excluye empates con lt (no lte) y permite primera categoría con historial reciente', async () => {
    const { service, aggregate } = fake(
      50,
      null,
      0,
      new Date('2026-01-31T09:00:00Z'),
    );
    const value = await service.features(t);
    expect(value.primera_vez_categoria).toBe(true);
    expect(value.monto_promedio_30d).toBe(50);
    expect(aggregate.mock.calls[1][0].where.fechaHora).toEqual({
      lt: t.fechaHora,
    });
  });
  it('consulta el historial español e inglés incluso al analizar una categoría española', async () => {
    const { service, aggregate } = fake(50, 40, 2, null);
    const value = await service.features({
      ...t,
      categoria: 'compras en línea',
    });
    expect(aggregate.mock.calls[1][0].where.categoria).toEqual({
      in: ['compras en línea', 'shopping_net'],
    });
    expect(value.monto_promedio_categoria).toBe(40);
    expect(value.primera_vez_categoria).toBe(false);
  });
});
