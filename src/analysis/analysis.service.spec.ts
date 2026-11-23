import { AnalysisService } from './analysis.service';
import type { HistoryService } from './history.service';
import type { InferenceClient } from './inference.client';
import { IntegrationError } from './inference.client';
import type { PrismaService } from '../../shared/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';

describe('Atomicidad y concurrencia del análisis', () => {
  function setup(fail = false) {
    let locked = false;
    let state = 'pendiente';
    const t = {
      id: 'TX-0000001',
      clienteId: 'c',
      monto: '10',
      categoria: 'home',
      fechaHora: new Date('2020-01-01'),
      estadoAnalisis: 'pendiente',
      solicitarAnalisis: true,
      cliente: { lat: 1, long: 2 },
      comercio: { lat: 3, long: 4 },
    };
    const prediction = jest.fn();
    const caso = jest.fn();
    const audit = jest.fn();
    const db = {
      $transaction: (fn: (tx: unknown) => unknown) => fn(db),
      transaccion: {
        findUnique: jest
          .fn()
          .mockImplementation(() => ({ ...t, estadoAnalisis: state })),
        count: jest.fn().mockResolvedValue(0),
        updateMany: jest.fn().mockImplementation(({ data }) => {
          state = data.estadoAnalisis ?? state;
          return { count: 1 };
        }),
      },
      cliente: {
        updateMany: jest.fn().mockImplementation(({ data }) => {
          if (data.leaseToken !== null) {
            if (locked) return { count: 0 };
            locked = true;
          } else locked = false;
          return { count: 1 };
        }),
        update: jest.fn(),
      },
      configuracion: {
        findUnique: jest.fn().mockResolvedValue({ umbral: 0.5 }),
      },
      versionModelo: {
        findFirst: jest.fn().mockResolvedValue({ version: '1' }),
      },
      regla: { findMany: jest.fn().mockResolvedValue([]) },
      prediccion: { create: prediction },
      caso: { create: caso },
      auditoria: { create: audit },
    };
    const history = {
      features: jest.fn().mockResolvedValue({
        monto_promedio_30d: 10,
        monto_promedio_categoria: 10,
        primera_vez_categoria: true,
        segundos_desde_ultima: 2592000,
      }),
    };
    const predict = fail
      ? jest.fn().mockRejectedValue(new IntegrationError('ML_TIMEOUT'))
      : jest.fn().mockResolvedValue({
          transaccion_id: t.id,
          puntaje_riesgo: 0.5,
          version_modelo: '1',
        });
    return {
      service: new AnalysisService(
        db as unknown as PrismaService,
        history as unknown as HistoryService,
        { predict } as unknown as InferenceClient,
      ),
      prediction,
      caso,
      audit,
      predict,
      db,
    };
  }
  it('evita dos llamadas concurrentes; guarda umbral, snapshot y caso', async () => {
    const { service, prediction, caso, predict } = setup();
    await Promise.all([
      service.analyze('TX-0000001'),
      service.analyze('TX-0000001'),
    ]);
    expect(predict).toHaveBeenCalledTimes(1);
    expect(predict.mock.calls[0][0].categoria).toBe('hogar');
    expect(prediction).toHaveBeenCalledTimes(1);
    expect(caso).toHaveBeenCalledTimes(1);
    expect(prediction.mock.calls[0][0].data).toMatchObject({
      resultado: 'Sospechosa',
      origenDecision: 'modelo',
      umbralAplicado: 0.5,
      reglasActivadas: [],
    });
  });
  it('timeout deja error sin predicción ni caso y audita el fallo', async () => {
    const { service, prediction, caso, audit, db } = setup(true);
    await service.analyze('TX-0000001');
    expect(prediction).not.toHaveBeenCalled();
    expect(caso).not.toHaveBeenCalled();
    expect(db.transaccion.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          estadoAnalisis: 'error',
          errorAnalisis: 'ML_TIMEOUT',
        }),
      }),
    );
    expect(audit.mock.calls[0][0].data.accion).toBe(
      'transaccion.analisis_error',
    );
  });
  it('regla crítica abre un único caso sin Python, versión activa ni umbral', async () => {
    const { service, db, predict, prediction, caso, audit } = setup(true);
    db.versionModelo.findFirst.mockResolvedValue(null);
    db.configuracion.findUnique.mockRejectedValue(
      new Error('No debe consultarse'),
    );
    db.regla.findMany.mockResolvedValue([
      {
        id: 'r',
        nombre: 'Primera',
        tipo: 'PRIMERA_CATEGORIA',
        parametros: {},
        severidad: 'critica',
        activa: true,
      },
    ]);
    await Promise.all([
      service.analyze('TX-0000001'),
      service.analyze('TX-0000001'),
    ]);
    await service.analyze('TX-0000001');
    expect(predict).not.toHaveBeenCalled();
    expect(db.versionModelo.findFirst).not.toHaveBeenCalled();
    expect(db.configuracion.findUnique).not.toHaveBeenCalled();
    expect(prediction).toHaveBeenCalledTimes(1);
    expect(prediction.mock.calls[0][0].data).toMatchObject({
      origenDecision: 'reglas',
      resultado: 'Sospechosa',
      puntajeRiesgo: null,
      versionModelo: null,
      umbralAplicado: null,
      peticionModelo: Prisma.DbNull,
    });
    expect(db.transaccion.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          estadoAnalisis: 'analizada',
          solicitarAnalisis: false,
          errorAnalisis: null,
        }),
      }),
    );
    expect(prediction.mock.calls[0][0].data.reglasActivadas[0].severidad).toBe(
      'critica',
    );
    expect(caso).toHaveBeenCalledTimes(1);
    expect(audit.mock.calls[0][0].data.detalles.origenDecision).toBe('reglas');
  });
  it.each(['informativa', 'alta'])(
    'regla %s sigue consultando Python y respetando el umbral',
    async (severidad) => {
      const { service, db, predict, prediction, caso } = setup();
      db.regla.findMany.mockResolvedValue([
        {
          id: 'r',
          nombre: 'Primera',
          tipo: 'PRIMERA_CATEGORIA',
          parametros: {},
          severidad,
          activa: true,
        },
      ]);
      predict.mockResolvedValue({
        transaccion_id: 'TX-0000001',
        puntaje_riesgo: 0.1,
        version_modelo: '1',
      });
      await service.analyze('TX-0000001');
      expect(predict).toHaveBeenCalledTimes(1);
      expect(prediction.mock.calls[0][0].data).toMatchObject({
        origenDecision: 'modelo',
        resultado: 'Sin alerta',
        puntajeRiesgo: 0.1,
      });
      expect(caso).not.toHaveBeenCalled();
    },
  );
  it.each([
    { activa: false, tipo: 'PRIMERA_CATEGORIA', parametros: {} },
    { activa: true, tipo: 'MONTO_MAYOR', parametros: { valor: 100 } },
  ])(
    'no omite el modelo por una crítica inactiva o no cumplida: %j',
    async (rule) => {
      const { service, db, predict } = setup();
      db.regla.findMany.mockResolvedValue([
        {
          id: 'r',
          nombre: 'Crítica',
          severidad: 'critica',
          ...rule,
        },
      ]);
      await service.analyze('TX-0000001');
      expect(predict).toHaveBeenCalledTimes(1);
    },
  );
  it('sin crítica y sin versión activa conserva el error de integración', async () => {
    const { service, db, predict, prediction, caso } = setup();
    db.versionModelo.findFirst.mockResolvedValue(null);
    await service.analyze('TX-0000001');
    expect(predict).not.toHaveBeenCalled();
    expect(prediction).not.toHaveBeenCalled();
    expect(caso).not.toHaveBeenCalled();
    expect(db.transaccion.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          estadoAnalisis: 'error',
          errorAnalisis: 'ML_NO_ACTIVE_VERSION',
        }),
      }),
    );
  });
});
