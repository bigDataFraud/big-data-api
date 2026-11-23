import type { OpenAPIObject, SchemaObject } from '@nestjs/swagger';
import { z } from 'zod';
import {
  closeSchema,
  createClientSchema,
  credentialsSchema,
  manualSchema,
  modelSchema,
  ruleSchema,
  thresholdSchema,
  userUpdateSchema,
} from './common/schemas';

/** Explicit public schemas: no ORM entity or internal dataset label is documented. */
export function enrichOpenApi(doc: OpenAPIObject) {
  const str = { type: 'string' } as const;
  const nullableString = { type: 'string', nullable: true } as const;
  const date = {
    type: 'string',
    format: 'date-time',
    example: '2026-11-21T10:30:00.000-05:00',
  } as const;
  const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
  const schema = (
    properties: SchemaObject['properties'],
    required?: string[],
  ): SchemaObject => ({ type: 'object', properties, required });
  const models: Record<string, SchemaObject> = {
    Error: schema(
      {
        statusCode: { type: 'integer' },
        message: { oneOf: [str, { type: 'array', items: str }] },
      },
      ['statusCode', 'message'],
    ),
    Profile: schema({
      id: { ...str, format: 'uuid' },
      email: { ...str, format: 'email' },
      rol: { ...str, enum: ['USUARIO_FINAL', 'OPERADOR', 'ADMINISTRADOR'] },
      clienteId: nullableString,
      cliente: {
        nullable: true,
        type: 'object',
        properties: {
          id: str,
          nombre: str,
          apellido: str,
          lat: { type: 'number' },
          long: { type: 'number' },
        },
      },
    }),
    Merchant: schema({
      id: str,
      nombre: str,
      categoria: {
        ...str,
        example: 'compras en línea',
        description:
          'Etiqueta española del modelo; comercios legados pueden conservar códigos ingleses equivalentes.',
      },
      lat: { type: 'number' },
      long: { type: 'number' },
    }),
    Prediction: schema({
      transaccionId: str,
      origenDecision: { ...str, enum: ['modelo', 'reglas'] },
      puntajeRiesgo: {
        type: 'number',
        minimum: 0,
        maximum: 1,
        nullable: true,
        description: 'Null cuando una regla crítica decide sin consultar IA.',
      },
      versionModelo: nullableString,
      resultado: { ...str, enum: ['Sospechosa', 'Sin alerta'] },
      umbralAplicado: { type: 'number', nullable: true },
      fechaAnalisis: date,
      reglasActivadas: {
        type: 'array',
        items: schema({
          id: str,
          nombre: str,
          tipo: str,
          severidad: str,
          parametros: { type: 'object', additionalProperties: true },
        }),
      },
    }),
    Case: schema({
      id: str,
      transaccionId: str,
      estado: { ...str, enum: ['Abierto', 'Cerrado'] },
      resolucion: {
        ...nullableString,
        enum: ['Fraude confirmado', 'Falso positivo', null],
      },
      comentario: nullableString,
      operadorId: nullableString,
      revisadoEn: { ...date, nullable: true },
      creadoEn: date,
      transaccion: ref('Transaction'),
    }),
    Transaction: schema({
      id: { ...str, example: 'TX-0000001' },
      clienteId: str,
      comercioId: str,
      monto: {
        ...str,
        example: '245.80',
        description: 'Decimal COP serializado como string, dos decimales',
      },
      fechaHora: date,
      categoria: {
        ...str,
        example: 'compras en línea',
        description:
          'Nuevas transacciones normalizadas a español; el histórico puede conservar códigos ingleses.',
      },
      canal: {
        ...str,
        enum: ['fisico', 'tarjeta', 'en_linea', 'punto_de_venta', 'otro'],
      },
      origen: str,
      estadoAnalisis: { ...str, enum: ['pendiente', 'analizada', 'error'] },
      errorAnalisis: nullableString,
      importacionId: nullableString,
      filaImportacion: { type: 'integer', nullable: true },
      prediccion: { ...ref('Prediction'), nullable: true },
      caso: { ...ref('Case'), nullable: true },
      comercio: ref('Merchant'),
    }),
    Token: schema({
      accessToken: str,
      expiresIn: { type: 'integer', description: 'Segundos' },
      tokenType: { ...str, enum: ['Bearer'] },
    }),
    Import: schema({
      id: str,
      estado: { ...str, enum: ['pendiente', 'completada'] },
      total: { type: 'integer' },
      procesadas: { type: 'integer' },
      aceptadas: { type: 'integer' },
      rechazadas: { type: 'integer' },
      errores: {
        type: 'array',
        items: schema({ fila: { type: 'integer' }, campo: str, motivo: str }),
      },
      resultados: schema({
        pendiente: { type: 'integer' },
        analizada: { type: 'integer' },
        error: { type: 'integer' },
      }),
    }),
    Retry: schema(
      { id: str, estadoAnalisis: { ...str, enum: ['pendiente'] } },
      ['id', 'estadoAnalisis'],
    ),
    ImportRow: schema({
      id: str,
      filaImportacion: { type: 'integer' },
      estadoAnalisis: { ...str, enum: ['pendiente', 'analizada', 'error'] },
      errorAnalisis: nullableString,
      prediccion: {
        type: 'object',
        nullable: true,
        properties: {
          resultado: { ...str, enum: ['Sospechosa', 'Sin alerta'] },
        },
      },
    }),
    Rule: schema({
      id: str,
      nombre: str,
      tipo: str,
      parametros: { type: 'object', additionalProperties: true },
      activa: { type: 'boolean' },
      severidad: str,
    }),
    Threshold: schema({
      id: { type: 'integer' },
      umbral: { type: 'number', minimum: 0, maximum: 1 },
    }),
    Model: schema({
      version: str,
      activa: { type: 'boolean' },
      creadoEn: date,
    }),
    Audit: schema({
      id: str,
      actor: str,
      accion: str,
      elemento: str,
      fecha: date,
      detalles: { type: 'object', additionalProperties: true },
    }),
    User: schema({
      id: str,
      email: str,
      rol: str,
      activo: { type: 'boolean' },
      clienteId: nullableString,
      creadoEn: date,
    }),
    Client: schema({
      id: str,
      nombre: str,
      apellido: str,
      lat: { type: 'number' },
      long: { type: 'number' },
    }),
    Metrics: schema({
      zonaHoraria: { ...str, example: 'America/Bogota' },
      total: { type: 'integer' },
      montoTotalCOP: str,
      estados: {
        type: 'array',
        items: schema({ estadoAnalisis: str, _count: { type: 'integer' } }),
      },
      resultados: {
        type: 'array',
        items: schema({ resultado: str, _count: { type: 'integer' } }),
      },
      casos: {
        type: 'array',
        items: schema({
          estado: str,
          resolucion: nullableString,
          _count: { type: 'integer' },
        }),
      },
    }),
  };
  for (const name of [
    'Merchant',
    'Transaction',
    'Case',
    'User',
    'Client',
    'Audit',
    'ImportRow',
  ]) {
    models[`${name}Page`] = schema({
      items: { type: 'array', items: ref(name) },
      total: { type: 'integer' },
      page: { type: 'integer' },
      limit: { type: 'integer' },
    });
  }
  doc.components ??= {};
  doc.components.schemas = { ...doc.components.schemas, ...models };
  const contracts: [
    string,
    'get' | 'post' | 'put' | 'patch',
    string,
    number,
    string,
    z.ZodType?,
  ][] = [
    [
      '/auth/register',
      'post',
      'Público: registrar usuario final sin cliente',
      201,
      'Profile',
      credentialsSchema,
    ],
    [
      '/auth/login',
      'post',
      'Público: obtener JWT Bearer',
      200,
      'Token',
      credentialsSchema,
    ],
    ['/auth/me', 'get', 'Autenticado: perfil actual', 200, 'Profile'],
    [
      '/comercios',
      'get',
      'Autenticado: listado paginado de comercios',
      200,
      'MerchantPage',
    ],
    [
      '/transacciones',
      'post',
      'USUARIO_FINAL: registrar y encolar análisis',
      202,
      'Transaction',
      manualSchema,
    ],
    [
      '/transacciones',
      'get',
      'USUARIO_FINAL: solo transacciones del cliente asociado',
      200,
      'TransactionPage',
    ],
    [
      '/transacciones/{id}',
      'get',
      'USUARIO_FINAL: detalle propio',
      200,
      'Transaction',
    ],
    [
      '/transacciones/{id}/reanalizar',
      'post',
      'USUARIO_FINAL: error → pendiente, sin predicción previa',
      202,
      'Retry',
    ],
    [
      '/transacciones/importaciones',
      'post',
      'USUARIO_FINAL: CSV multipart, 10000 filas, 5 MiB, campo archivo',
      202,
      'Import',
    ],
    [
      '/transacciones/importaciones/{id}',
      'get',
      'USUARIO_FINAL: progreso propio con errores de validación por fila',
      200,
      'Import',
    ],
    [
      '/transacciones/importaciones/{id}/filas',
      'get',
      'USUARIO_FINAL: resultados por fila paginados',
      200,
      'ImportRowPage',
    ],
    [
      '/casos',
      'get',
      'OPERADOR: abiertos por riesgo descendente',
      200,
      'CasePage',
    ],
    [
      '/casos/{id}',
      'get',
      'OPERADOR: detalle, reglas históricas y resolución',
      200,
      'Case',
    ],
    [
      '/casos/{id}/cerrar',
      'post',
      'OPERADOR exclusivamente: cierre irreversible',
      200,
      'Case',
      closeSchema,
    ],
    [
      '/admin/usuarios',
      'get',
      'ADMINISTRADOR: usuarios paginados',
      200,
      'UserPage',
    ],
    [
      '/admin/clientes',
      'get',
      'ADMINISTRADOR: clientes disponibles para asociación',
      200,
      'ClientPage',
    ],
    [
      '/admin/clientes',
      'post',
      'ADMINISTRADOR: crear cliente sin asociarlo a un usuario',
      201,
      'Client',
      createClientSchema,
    ],
    [
      '/admin/usuarios/{id}',
      'patch',
      'ADMINISTRADOR: rol, activación y asociación controlada',
      200,
      'User',
      userUpdateSchema,
    ],
    [
      '/admin/reglas',
      'get',
      'ADMINISTRADOR: catálogo completo (array)',
      200,
      'Rule',
    ],
    [
      '/admin/reglas',
      'post',
      'ADMINISTRADOR: crear regla (inactiva por defecto)',
      201,
      'Rule',
      ruleSchema,
    ],
    [
      '/admin/reglas/{id}',
      'put',
      'ADMINISTRADOR: reemplazar definición completa',
      200,
      'Rule',
      ruleSchema,
    ],
    ['/admin/umbral', 'get', 'ADMINISTRADOR: umbral actual', 200, 'Threshold'],
    [
      '/admin/umbral',
      'put',
      'ADMINISTRADOR: cambiar umbral',
      200,
      'Threshold',
      thresholdSchema,
    ],
    [
      '/admin/modelos',
      'get',
      'ADMINISTRADOR: versiones (array); máximo una activa',
      200,
      'Model',
    ],
    [
      '/admin/modelos/activo',
      'put',
      'ADMINISTRADOR: crear/activar versión atómicamente',
      200,
      'Model',
      modelSchema,
    ],
    [
      '/admin/auditoria',
      'get',
      'ADMINISTRADOR: auditoría de solo lectura',
      200,
      'AuditPage',
    ],
    [
      '/admin/metricas',
      'get',
      'ADMINISTRADOR: métricas por fecha de transacción en Colombia',
      200,
      'Metrics',
    ],
  ];
  for (const [path, method, summary, status, output, input] of contracts) {
    const operation = doc.paths[path]?.[method];
    if (!operation) throw new Error(`Ruta OpenAPI ausente: ${method} ${path}`);
    operation.summary = summary;
    if (!path.startsWith('/auth/') || path === '/auth/me')
      operation.security = [{ bearer: [] }];
    if (input)
      operation.requestBody = {
        required: true,
        content: {
          'application/json': {
            schema: z.toJSONSchema(input, {
              io: 'input',
              unrepresentable: 'any',
            }) as SchemaObject,
          },
        },
      };
    const array =
      method === 'get' && ['/admin/modelos', '/admin/reglas'].includes(path);
    operation.responses = {
      [status]: {
        description:
          status === 202
            ? 'Aceptado: consultar progreso/detalle; Python no bloquea esta petición'
            : 'Éxito',
        content: {
          'application/json': {
            schema: array ? { type: 'array', items: ref(output) } : ref(output),
          },
        },
      },
      ...Object.fromEntries(
        [400, 401, 403, 404, 409, 413, 429, 500].map((s) => [
          s,
          {
            description: {
              400: 'Validación',
              401: 'JWT ausente, inválido o expirado',
              403: 'Rol no autorizado',
              404: 'No encontrado o no pertenece al cliente',
              409: 'Conflicto o estado no permite acción',
              413: 'Archivo mayor a 5 MiB',
              429: 'Límite de peticiones',
              500: 'Error interno',
            }[s],
            content: { 'application/json': { schema: ref('Error') } },
          },
        ]),
      ),
    };
    if (
      method === 'get' &&
      (output.endsWith('Page') || path === '/admin/metricas')
    ) {
      operation.parameters = [
        ...(operation.parameters ?? []),
        ...[
          ['page', { type: 'integer', default: 1, minimum: 1 }],
          ['limit', { type: 'integer', default: 20, minimum: 1, maximum: 100 }],
          ['buscar', { type: 'string', maxLength: 80 }],
          ['desde', { type: 'string', format: 'date' }],
          ['hasta', { type: 'string', format: 'date' }],
          ...(path === '/transacciones'
            ? [
                [
                  'estado',
                  { type: 'string', enum: ['pendiente', 'analizada', 'error'] },
                ],
                [
                  'resultado',
                  { type: 'string', enum: ['Sospechosa', 'Sin alerta'] },
                ],
              ]
            : []),
        ].map(([name, s]) => ({
          name: name as string,
          in: 'query' as const,
          required: false,
          schema: s as SchemaObject,
        })),
      ];
    }
  }
  doc.paths['/docs-json'] = {
    get: {
      summary: 'Documento OpenAPI',
      responses: { 200: { description: 'OpenAPI JSON' } },
    },
  };
  return doc;
}
