import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { InferenceClient } from './inference.client';
import type { InferencePayload } from './inference.client';
import { envs } from '../config/envs';

describe('Contrato HTTP Python con servidor mock real', () => {
  let server: Server;
  let response: unknown;
  let mode: 'ok' | 'http' | 'timeout';
  let received: unknown;
  const payload: InferencePayload = {
    transaccion_id: 'TX-0000001',
    monto: 245.8,
    fecha_hora: '2026-11-21T10:30:00-05:00',
    categoria: 'shopping_net',
    cliente_lat: 36,
    cliente_long: -81,
    comercio_lat: 36,
    comercio_long: -82,
    monto_promedio_30d: 62.4,
    monto_promedio_categoria: 15.2,
    primera_vez_categoria: false,
    segundos_desde_ultima: 540,
  };
  const client = new InferenceClient();
  beforeAll(async () => {
    server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      received = JSON.parse(Buffer.concat(chunks).toString());
      if (mode === 'timeout') return;
      res.writeHead(mode === 'http' ? 503 : 200, {
        'Content-Type': 'application/json',
      });
      res.end(JSON.stringify(response));
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    envs.mlPredictUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/predict`;
  });
  beforeEach(() => {
    mode = 'ok';
    response = {
      transaccion_id: payload.transaccion_id,
      puntaje_riesgo: 0.92,
      version_modelo: '1.0.0',
    };
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  it('envía JSON exacto y no envía identidad ni etiqueta', async () => {
    expect((await client.predict(payload, '1.0.0')).puntaje_riesgo).toBe(0.92);
    expect(received).toEqual(payload);
  });
  it.each([
    { transaccion_id: 'otro', puntaje_riesgo: 0.2, version_modelo: '1.0.0' },
    {
      transaccion_id: 'TX-0000001',
      puntaje_riesgo: '0.2',
      version_modelo: '1.0.0',
    },
    {
      transaccion_id: 'TX-0000001',
      puntaje_riesgo: 1.1,
      version_modelo: '1.0.0',
    },
    {
      transaccion_id: 'TX-0000001',
      puntaje_riesgo: -0.1,
      version_modelo: '1.0.0',
    },
    { transaccion_id: 'TX-0000001', puntaje_riesgo: 0.2, version_modelo: '' },
  ])('rechaza respuesta inválida %j', async (value) => {
    response = value;
    await expect(client.predict(payload, '1.0.0')).rejects.toThrow(
      'ML_INVALID_RESPONSE',
    );
  });
  it('rechaza discrepancia de versión', async () => {
    await expect(client.predict(payload, '2.0.0')).rejects.toThrow(
      'ML_VERSION_MISMATCH',
    );
  });
  it('rechaza 503', async () => {
    mode = 'http';
    await expect(client.predict(payload, '1.0.0')).rejects.toThrow(
      'ML_HTTP_ERROR',
    );
  });
  it('aborta a los 3 segundos', async () => {
    mode = 'timeout';
    const start = Date.now();
    await expect(client.predict(payload, '1.0.0')).rejects.toThrow(
      'ML_TIMEOUT',
    );
    expect(Date.now() - start).toBeLessThan(4000);
  }, 6000);
});
