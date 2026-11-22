import { colombia, dayRange, parseDate } from './time';
import {
  credentialsSchema,
  manualSchema,
  montoSchema,
  closeSchema,
  canal,
  thresholdSchema,
} from './schemas';
import { parseAppCsv } from '../transactions/import.service';
import { automaticResult, evaluateRules } from '../analysis/rules';
import { present } from './presentation';
import { Prisma } from '../../generated/prisma/client';
import { shiftDays } from '../commands/historical';

describe('Reglas de negocio y Colombia', () => {
  it('acepta solo los cinco canales manuales y conserva compatibilidad sin canal', () => {
    const body = { comercioId: '00000000-0000-4000-8000-000000000001', monto: 1 };
    for (const canal of ['fisico', 'tarjeta', 'en_linea', 'punto_de_venta', 'otro']) {
      expect(manualSchema.parse({ ...body, canal }).canal).toBe(canal);
    }
    expect(manualSchema.parse(body).canal).toBeUndefined();
    for (const canal of ['inventado', '', null, 1]) {
      expect(manualSchema.safeParse({ ...body, canal }).success).toBe(false);
    }
  });
  it.each([0, -1, 500000000.01, Infinity, NaN, 1.001])(
    'rechaza monto %s',
    (monto) => {
      expect(montoSchema.safeParse(monto).success).toBe(false);
    },
  );
  it('acepta extremos permitidos y no permite datos derivados ni escalada de rol', () => {
    expect(montoSchema.parse(0.01)).toBe(0.01);
    expect(montoSchema.parse(500000000)).toBe(500000000);
    expect(
      credentialsSchema.safeParse({
        email: 'u@example.com',
        password: 'test-password-123',
        rol: 'ADMINISTRADOR',
      }).success,
    ).toBe(false);
    expect(
      manualSchema.safeParse({
        comercioId: '00000000-0000-4000-8000-000000000001',
        monto: 1,
        clienteId: 'otro',
      }).success,
    ).toBe(false);
    expect(thresholdSchema.safeParse({ umbral: 1.01 }).success).toBe(false);
    expect(thresholdSchema.parse({ umbral: 0 })).toEqual({ umbral: 0 });
    expect(thresholdSchema.parse({ umbral: 1 })).toEqual({ umbral: 1 });
    expect(
      closeSchema.safeParse({
        resolucion: 'Fraude confirmado',
        comentario: '  ',
      }).success,
    ).toBe(false);
  });
  it('interpreta CSV sin offset como Colombia y preserva medianoche local', () => {
    expect(parseDate('2020-11-21T23:59:59').toISOString()).toBe(
      '2020-11-22T04:59:59.000Z',
    );
    expect(colombia(new Date('2020-11-22T04:59:59Z'))).toBe(
      '2020-11-21T23:59:59.000-05:00',
    );
    expect(parseDate('2020-11-21T23:59:59-05:00')).toEqual(
      parseDate('2020-11-22T04:59:59Z'),
    );
  });
  it('rechaza fecha futura e inválida incluso si JS normaliza el día', () => {
    expect(() => parseDate('2999-01-01T00:00:00')).toThrow();
    expect(() => parseDate('2020-02-30T00:00:00')).toThrow();
    expect(() => parseDate('not a date')).toThrow();
  });
  it('rango de día inclusivo/exclusivo en Colombia', () => {
    const range = dayRange('2026-11-21', '2026-11-21');
    expect(range.gte?.toISOString()).toBe('2026-11-21T05:00:00.000Z');
    expect(range.lt?.toISOString()).toBe('2026-11-22T05:00:00.000Z');
    expect(() => dayRange('2026-11-22', '2026-11-21')).toThrow();
    expect(
      shiftDays(
        new Date('2020-01-02T04:00:00Z'),
        new Date('2020-01-04T04:00:00Z'),
      ),
    ).toBe(2);
  });
  it('CSV: columnas, comillas, filas y límites', () => {
    const header = 'cliente_id,comercio_id,fecha_hora,monto,categoria\n';
    expect(() => parseAppCsv(Buffer.from('monto\n2'))).toThrow();
    expect(() => parseAppCsv(Buffer.from(header + '"invalid'))).toThrow();
    expect(() =>
      parseAppCsv(Buffer.from(header + 'a,b,c,1,home\n'.repeat(10001))),
    ).toThrow();
    expect(parseAppCsv(Buffer.from(header + 'a,b,c,1,home'))[0].fila).toBe(2);
  });
  it('umbral exacto, regla crítica y snapshot', () => {
    expect(automaticResult(0.5, 0.5, [])).toBe('Sospechosa');
    expect(automaticResult(0.49, 0.5, [])).toBe('Sin alerta');
    const rules = [
      {
        id: 'r',
        nombre: 'primera',
        tipo: 'PRIMERA_CATEGORIA',
        parametros: {},
        severidad: 'critica',
        activa: true,
      },
    ];
    const fired = evaluateRules(rules, 1, {
      monto_promedio_30d: 1,
      monto_promedio_categoria: 1,
      primera_vez_categoria: true,
      segundos_desde_ultima: 2592000,
    });
    expect(automaticResult(0, 1, fired)).toBe('Sospechosa');
    rules[0].severidad = 'alta';
    expect(fired[0].severidad).toBe('critica');
    expect(canal('shopping_net')).toBe('en_linea');
    expect(canal('grocery_pos')).toBe('punto_de_venta');
    expect(canal('home')).toBe('otro');
  });
  it('no filtra etiquetas privadas ni contraseñas, mantiene COP decimal', () => {
    expect(
      present({
        monto: new Prisma.Decimal('245.80'),
        etiquetaDataset: true,
        passwordHash: 'secret',
        idOrigen: 'raw',
        nested: { datasetKey: 'hash' },
      }),
    ).toEqual({ monto: '245.80', nested: {} });
  });
});
