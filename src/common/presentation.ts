import { colombia } from './time';
import { Prisma } from '../../generated/prisma/client';

/** Defense in depth: these keys must never cross the public API boundary. */
const internal = new Set([
  'passwordHash',
  'etiquetaDataset',
  'idOrigen',
  'datasetKey',
  'authUserId',
  'leaseToken',
  'leaseUntil',
  'intentoToken',
  'actorId',
  'solicitarAnalisis',
  'peticionModelo',
]);
export function present(value: unknown): unknown {
  if (value instanceof Date) return colombia(value);
  if (value instanceof Prisma.Decimal) return value.toFixed(2);
  if (Array.isArray(value)) return value.map(present);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !internal.has(key))
        .map(([key, v]) => [key, present(v)]),
    );
  }
  return value;
}
