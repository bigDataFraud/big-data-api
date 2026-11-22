import type { HistoryFeatures } from './history.service';
import type { Regla } from '../../generated/prisma/client';

export type RuleSnapshot = {
  id: string;
  nombre: string;
  tipo: string;
  parametros: object;
  severidad: string;
};
/** No rules are seeded. Administrators explicitly opt into each typed rule. */
export function evaluateRules(
  rules: Regla[],
  monto: number,
  history: HistoryFeatures,
): RuleSnapshot[] {
  return rules
    .filter((r) => {
      if (!r.activa) return false;
      const value = (r.parametros as { valor?: number }).valor;
      switch (r.tipo) {
        case 'MONTO_MAYOR':
          return value !== undefined && monto > value;
        case 'RATIO_PROMEDIO_30D_MAYOR':
          return (
            value !== undefined && monto / history.monto_promedio_30d > value
          );
        case 'PRIMERA_CATEGORIA':
          return history.primera_vez_categoria;
        default:
          throw new Error('RULE_UNSUPPORTED');
      }
    })
    .map((r) => ({
      id: r.id,
      nombre: r.nombre,
      tipo: r.tipo,
      parametros: r.parametros as object,
      severidad: r.severidad,
    }));
}
export function automaticResult(
  score: number,
  threshold: number,
  rules: RuleSnapshot[],
) {
  return score >= threshold || rules.some((r) => r.severidad === 'critica')
    ? 'Sospechosa'
    : 'Sin alerta';
}
