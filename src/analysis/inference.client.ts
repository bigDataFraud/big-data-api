import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { envs } from '../config/envs';
import type { HistoryFeatures } from './history.service';

export interface InferencePayload extends HistoryFeatures {
  transaccion_id: string;
  monto: number;
  fecha_hora: string;
  categoria: string;
  cliente_lat: number;
  cliente_long: number;
  comercio_lat: number;
  comercio_long: number;
}
const responseSchema = z.object({
  transaccion_id: z.string(),
  puntaje_riesgo: z.number().finite().min(0).max(1),
  version_modelo: z.string().trim().min(1).max(100),
});
export class IntegrationError extends Error {
  constructor(
    message: string,
    readonly details?: { esperada: string; recibida: string },
  ) {
    super(message);
  }
}
@Injectable()
export class InferenceClient {
  async predict(payload: InferencePayload, expectedVersion: string) {
    try {
      const response = await fetch(envs.mlPredictUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(3000),
        redirect: 'error',
      });
      if (!response.ok) throw new IntegrationError('ML_HTTP_ERROR');
      // The abort signal also bounds consumption of the response body.
      const text = await response.text();
      if (text.length > 16384)
        throw new IntegrationError('ML_INVALID_RESPONSE');
      const parsed = responseSchema.safeParse(JSON.parse(text));
      if (
        !parsed.success ||
        parsed.data.transaccion_id !== payload.transaccion_id
      )
        throw new IntegrationError('ML_INVALID_RESPONSE');
      if (parsed.data.version_modelo !== expectedVersion)
        throw new IntegrationError('ML_VERSION_MISMATCH', {
          esperada: expectedVersion,
          recibida: parsed.data.version_modelo,
        });
      return parsed.data;
    } catch (error) {
      if (error instanceof IntegrationError) throw error;
      throw new IntegrationError(
        (error as Error).name === 'TimeoutError'
          ? 'ML_TIMEOUT'
          : 'ML_UNAVAILABLE_OR_INVALID',
      );
    }
  }
}
