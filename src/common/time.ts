import { BadRequestException } from '@nestjs/common';

/** Colombia has no DST. Never use the process/database local timezone. */
export function colombia(date: Date): string {
  return new Date(date.getTime() - 5 * 3600000)
    .toISOString()
    .replace('Z', '-05:00');
}

export function parseDate(value: string, future = false): Date {
  const pattern =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})?$/;
  if (!pattern.test(value))
    throw new BadRequestException('fecha_hora: ISO 8601 inválido');
  const local = value.slice(0, 19);
  const components = local.split(/\D/).map(Number);
  const check = new Date(
    Date.UTC(
      components[0],
      components[1] - 1,
      components[2],
      components[3],
      components[4],
      components[5],
    ),
  );
  if (check.toISOString().slice(0, 19) !== local)
    throw new BadRequestException('fecha_hora: fecha inválida');
  const result = new Date(
    /[Zz]$|[+-]\d{2}:\d{2}$/.test(value) ? value : `${value}-05:00`,
  );
  if (
    !Number.isFinite(result.getTime()) ||
    (!future && result.getTime() > Date.now())
  ) {
    throw new BadRequestException('fecha_hora: inválida o futura');
  }
  return result;
}

export function dayRange(desde?: string, hasta?: string) {
  function day(s: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s))
      throw new BadRequestException('Día inválido: use YYYY-MM-DD');
    return parseDate(`${s}T00:00:00-05:00`, true);
  }
  const gte = desde ? day(desde) : undefined;
  const lt = hasta ? new Date(day(hasta).getTime() + 86400000) : undefined;
  if (gte && lt && gte >= lt)
    throw new BadRequestException('Rango de fechas inválido');
  return { gte, lt };
}
