import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../shared/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { HistoryService } from './history.service';
import { InferenceClient, IntegrationError } from './inference.client';
import { automaticResult, evaluateRules } from './rules';
import { colombia } from '../common/time';
import { categoriaSchema } from '../common/schemas';

@Injectable()
export class AnalysisService {
  constructor(
    private readonly db: PrismaService,
    private readonly history: HistoryService,
    private readonly ml: InferenceClient,
  ) {}

  async analyze(id: string) {
    const token = randomUUID();
    const now = new Date();
    const transaction = await this.db.$transaction(async (tx) => {
      const t = await tx.transaccion.findUnique({
        where: { id },
        include: { cliente: true, comercio: true },
      });
      if (!t || t.estadoAnalisis !== 'pendiente' || !t.solicitarAnalisis)
        return null;
      const claimed = await tx.cliente.updateMany({
        where: {
          id: t.clienteId,
          OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
        },
        data: {
          leaseToken: token,
          leaseUntil: new Date(now.getTime() + 60000),
        },
      });
      if (!claimed.count) return null;
      // Serialize each client chronologically, including after a worker restart.
      const earlier = await tx.transaccion.count({
        where: {
          clienteId: t.clienteId,
          solicitarAnalisis: true,
          estadoAnalisis: 'pendiente',
          OR: [
            { fechaHora: { lt: t.fechaHora } },
            { fechaHora: t.fechaHora, id: { lt: t.id } },
          ],
        },
      });
      if (earlier) {
        await tx.cliente.update({
          where: { id: t.clienteId },
          data: { leaseToken: null, leaseUntil: null },
        });
        return null;
      }
      const stillPending = await tx.transaccion.updateMany({
        where: { id, estadoAnalisis: 'pendiente', solicitarAnalisis: true },
        data: { intentoToken: token },
      });
      if (!stillPending.count) {
        await tx.cliente.update({
          where: { id: t.clienteId },
          data: { leaseToken: null, leaseUntil: null },
        });
        return null;
      }
      return t;
    });
    if (!transaction) return false;
    try {
      const [history, rules] = await Promise.all([
        this.history.features(transaction),
        this.db.regla.findMany({
          where: { activa: true },
          orderBy: { id: 'asc' },
        }),
      ]);
      const activated = evaluateRules(
        rules,
        Number(transaction.monto),
        history,
      );
      const critical = activated.some((rule) => rule.severidad === 'critica');
      // Rule decisions do not depend on model availability, version or threshold.
      const payload = critical
        ? null
        : {
            transaccion_id: id,
            monto: Number(transaction.monto),
            fecha_hora: colombia(transaction.fechaHora),
            categoria: categoriaSchema.parse(transaction.categoria),
            cliente_lat: transaction.cliente.lat,
            cliente_long: transaction.cliente.long,
            comercio_lat: transaction.comercio.lat,
            comercio_long: transaction.comercio.long,
            ...history,
          };
      let prediction: Awaited<ReturnType<InferenceClient['predict']>> | null =
        null;
      let threshold: number | null = null;
      if (payload) {
        const [configuration, model] = await Promise.all([
          this.db.configuracion.findUnique({ where: { id: 1 } }),
          this.db.versionModelo.findFirst({ where: { activa: true } }),
        ]);
        if (!model) throw new IntegrationError('ML_NO_ACTIVE_VERSION');
        threshold = configuration?.umbral ?? 0.5;
        // No database transaction is open during this network request.
        prediction = await this.ml.predict(payload, model.version);
      }
      const origin = critical ? 'reglas' : 'modelo';
      const result = prediction
        ? automaticResult(prediction.puntaje_riesgo, threshold!, activated)
        : 'Sospechosa';
      await this.db.$transaction(async (tx) => {
        const lease = await tx.cliente.updateMany({
          where: {
            id: transaction.clienteId,
            leaseToken: token,
            leaseUntil: { gt: new Date() },
          },
          data: { leaseToken: null, leaseUntil: null },
        });
        if (!lease.count) throw new Error('LEASE_LOST');
        const updated = await tx.transaccion.updateMany({
          where: { id, intentoToken: token, estadoAnalisis: 'pendiente' },
          data: {
            estadoAnalisis: 'analizada',
            intentoToken: null,
            solicitarAnalisis: false,
            errorAnalisis: null,
          },
        });
        if (!updated.count) throw new Error('LEASE_LOST');
        await tx.prediccion.create({
          data: {
            transaccionId: id,
            origenDecision: origin,
            puntajeRiesgo: prediction?.puntaje_riesgo ?? null,
            versionModelo: prediction?.version_modelo ?? null,
            resultado: result,
            umbralAplicado: threshold,
            peticionModelo: payload
              ? (payload as unknown as Prisma.InputJsonObject)
              : Prisma.DbNull,
            reglasActivadas: activated as unknown as Prisma.InputJsonArray,
          },
        });
        if (result === 'Sospechosa')
          await tx.caso.create({ data: { transaccionId: id } });
        await tx.auditoria.create({
          data: {
            actorId: transaction.actorId ?? 'sistema',
            accion: 'transaccion.analisis',
            elemento: id,
            detalles: {
              resultado: result,
              origenDecision: origin,
              version: prediction?.version_modelo ?? null,
              umbral: threshold,
            },
          },
        });
      });
    } catch (error) {
      const code =
        error instanceof IntegrationError
          ? error.message
          : 'ANALYSIS_RECOVERABLE_ERROR';
      await this.db.$transaction(async (tx) => {
        const lease = await tx.cliente.updateMany({
          where: { id: transaction.clienteId, leaseToken: token },
          data: { leaseToken: null, leaseUntil: null },
        });
        if (!lease.count) return;
        const changed = await tx.transaccion.updateMany({
          where: { id, intentoToken: token, estadoAnalisis: 'pendiente' },
          data: {
            estadoAnalisis: 'error',
            solicitarAnalisis: false,
            intentoToken: null,
            errorAnalisis: code,
          },
        });
        if (changed.count)
          await tx.auditoria.create({
            data: {
              actorId: 'sistema',
              accion: 'transaccion.analisis_error',
              elemento: id,
              detalles: {
                codigo: code,
                ...(error instanceof IntegrationError ? error.details : {}),
              },
            },
          });
      });
    }
    return true;
  }
}
