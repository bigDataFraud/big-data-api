import { z } from 'zod';
import categories from '../../config/categorias.json';
import { categoryCode, normalizeCategory } from './categories';
import { dayRange } from './time';

export const categorias = categories;
export const createClientSchema = z.strictObject({
  nombre: z.string().trim().min(1).max(120),
  apellido: z.string().trim().min(1).max(120),
  genero: z.enum(['M', 'F']),
  ocupacion: z.string().trim().min(1).max(200),
  fechaNacimiento: z.iso
    .date()
    .refine(
      (value) =>
        value <= new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10),
      'La fecha de nacimiento no puede ser futura',
    ),
  ciudad: z.string().trim().min(1).max(120),
  estado: z.string().trim().min(1).max(120),
  lat: z.number().finite().min(-90).max(90),
  long: z.number().finite().min(-180).max(180),
});
export const categoriaSchema = z
  .string()
  .transform(normalizeCategory)
  .refine((v) => categories.includes(v), 'Categoría no permitida');
export const montoSchema = z
  .number()
  .finite()
  .positive()
  .max(500000000)
  .refine(
    (v) => Math.abs(v * 100 - Math.round(v * 100)) < 0.00001,
    'Máximo dos decimales COP',
  );
export const credentialsSchema = z.strictObject({
  email: z
    .email()
    .max(254)
    .transform((v) => v.toLowerCase()),
  password: z.string().min(12).max(128),
});
export const canalSchema = z.enum([
  'fisico',
  'tarjeta',
  'en_linea',
  'punto_de_venta',
  'otro',
]);
export const manualSchema = z.strictObject({
  comercioId: z.uuid(),
  monto: montoSchema,
  canal: canalSchema.optional(),
});
export const paginationSchema = z
  .strictObject({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    buscar: z.string().max(80).optional(),
    estado: z.enum(['pendiente', 'analizada', 'error']).optional(),
    resultado: z.enum(['Sospechosa', 'Sin alerta']).optional(),
    desde: z.string().optional(),
    hasta: z.string().optional(),
  })
  .superRefine((v, ctx) => {
    try {
      dayRange(v.desde, v.hasta);
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Rango de días inválido' });
    }
  });
export type PageQuery = z.infer<typeof paginationSchema>;
export const userUpdateSchema = z
  .strictObject({
    rol: z.enum(['USUARIO_FINAL', 'OPERADOR', 'ADMINISTRADOR']).optional(),
    activo: z.boolean().optional(),
    clienteId: z.uuid().nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0);
export const ruleSchema = z
  .strictObject({
    nombre: z.string().trim().min(1).max(120),
    tipo: z.enum([
      'MONTO_MAYOR',
      'RATIO_PROMEDIO_30D_MAYOR',
      'PRIMERA_CATEGORIA',
    ]),
    parametros: z.strictObject({
      valor: z.number().finite().positive().optional(),
    }),
    severidad: z.enum(['informativa', 'alta', 'critica']),
    activa: z.boolean().default(false),
  })
  .refine(
    (v) => v.tipo === 'PRIMERA_CATEGORIA' || v.parametros.valor !== undefined,
    'Falta parametros.valor',
  );
export const thresholdSchema = z.strictObject({
  umbral: z.number().finite().min(0).max(1),
});
export const modelSchema = z.strictObject({
  version: z.string().trim().min(1).max(100),
});
export const closeSchema = z.strictObject({
  resolucion: z.enum(['Fraude confirmado', 'Falso positivo']),
  comentario: z.string().trim().min(1).max(2000),
});
export function canal(categoria: string) {
  const code = categoryCode(categoria);
  return code.endsWith('_net')
    ? 'en_linea'
    : code.endsWith('_pos')
      ? 'punto_de_venta'
      : 'otro';
}
