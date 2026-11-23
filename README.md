# Backend de detección de fraude financiero

NestJS 12, TypeScript, Prisma **7.10** y PostgreSQL/Supabase. No requiere que Python esté disponible para iniciar. API, contratos y ejemplos Next.js: **[docs/api.md](docs/api.md)**. Swagger: `/docs`; JSON: `/docs-json`; copia versionada: `docs/openapi.json`.

Esquema documentado campo por campo: **[Diccionario de datos Prisma/PostgreSQL](docs/data-dictionary.md)**. Incluye nombres de columnas, tipos, valores por defecto, relaciones, permisos temporales de análisis (`leaseToken`, `leaseUntil`, `intentoToken`), ciclos de estados y diferencias entre cliente, actor y operador.

## Configuración

Node.js 22.12+ (recomendado 24), npm y PostgreSQL. Se conservan el cliente Prisma generado en `generated/prisma` y `shared/prisma/PrismaService`. Las variables se validan con **Joi**; nunca subir `.env`.

```powershell
npm ci
Copy-Item .env.example .env
# Editar .env: DATABASE_URL, JWT_SECRET (mínimo 32 caracteres aleatorios),
# ML_PREDICT_URL (endpoint completo), CORS_ORIGINS.
npm run prisma:generate
npm run build
```

`ML_PREDICT_URL=http://localhost:8000/predict` es una URL de desarrollo, no un servicio incluido. Configurar una versión activa con la API administrativa para análisis mediante IA. Sin versión y sin regla crítica activada, el análisis termina en error recuperable `ML_NO_ACTIVE_VERSION`. Una regla crítica activada decide Sospechosa y abre el caso sin llamar a Python ni consultar versión/umbral.

### Migración de decisiones por reglas críticas

La migración `20261122010000_critical_rule_decisions` **se aplicó a la instancia Supabase configurada**, por solicitud explícita, con `npm run db:migrate`. `prisma migrate status` confirmó que no quedan migraciones pendientes. En otros entornos debe aplicarse antes de ejecutar el código actualizado (primero en staging). Conserva predicciones existentes con `origenDecision=modelo`; permite decisiones `reglas` sin inventar puntaje, versión, petición ni umbral. El frontend debe admitir esos campos null. La relación API sigue llamándose `prediccion` por compatibilidad, pero ahora representa decisiones tanto por reglas como por IA.

### Base de datos y migraciones

**Estado actual:** por solicitud explícita posterior, se aplicó `20261122000000_fraud_backend` a la instancia Supabase configurada en `DATABASE_URL` mediante `npm run db:migrate`. `prisma migrate status` confirmó que no quedan migraciones pendientes. Antes se probaron ambas migraciones en PostgreSQL embebido aislado (PGlite), incluyendo datos del esquema original. Docker no estaba ejecutándose en el entorno de desarrollo. La aplicación de la migración no sustituye una prueba completa del flujo de negocio con Prisma contra Supabase.

1. Crear una base de staging aislada o una rama Supabase y apuntar `DATABASE_URL` a ella.
2. Para migraciones usar conexión directa o pooler **session**, no el pooler transaction.
3. Respaldar y revisar `prisma/migrations/20261122000000_fraud_backend/migration.sql`.
4. Ejecutar:

```powershell
npm run db:migrate
npm run start:prod
```

Si la base ya tiene las tablas iniciales pero no historial Prisma, verificar que coincidan exactamente antes de marcar **solo** la migración inicial:
`npx prisma migrate resolve --applied 20261121235214_init --config prisma7.config.ts`. No usar `db push`, reset ni marcar como aplicada la migración nueva.

La migración conserva columnas existentes, `Decimal(15,2)`, `timestamptz` y los índices de historial. `etiqueta_dataset` e `id_origen` siguen siendo los nombres físicos de `is_fraud` y `trans_num`. La nueva asociación de cuentas es `usuarios.cliente_id`; `clientes.auth_user_id` se conserva como dato legado, no se confía en él para autenticar ni se reasocia automáticamente.

La secuencia continúa después del máximo ID `TX-*` existente, soporta concurrencia, saltos y más de siete dígitos. Predicción/caso tienen unicidad por transacción. Hay índice parcial de una sola versión activa, constraints de puntaje/monto/umbral y trigger que impide modificar casos cerrados. Los checks de monto/puntaje son `NOT VALID` para no bloquear registros legados inválidos; sí se aplican a escrituras nuevas. Revisar esos registros y ejecutar `VALIDATE CONSTRAINT` en staging antes de producción.

**Decisiones legadas:** las predicciones anteriores no contenían umbral ni resultado. Se conserva su payload/versión/puntaje, se usa explícitamente 0,5 como umbral supuesto para completar resultado y casos; verificar ese supuesto antes de desplegar. No se inventa una versión activa a partir de datos antiguos.

### Primer administrador

Definir temporalmente `ADMIN_EMAIL` y `ADMIN_PASSWORD` (mínimo 16 caracteres, sin valor por defecto):

```powershell
npm run admin:create
```

El comando no imprime credenciales, no promueve cuentas existentes y se niega si ya existe algún administrador; bloqueo de BD contra ejecuciones concurrentes. Borrar las variables después. Los demás usuarios se registran por `/auth/register`; un administrador cambia rol y asocia un cliente existente desde `/admin/usuarios/:id`.

### Histórico separado de la importación de la aplicación

No hay CSV ni notebook en el repositorio inspeccionado. El comando soporta el formato Fraud Detection sintético con columnas:

```text
trans_num,cc_num,trans_date_trans_time,amt,category,first,last,gender,job,dob,city,state,lat,long,merchant,merch_lat,merch_long,is_fraud
```

Admite columnas adicionales (por ejemplo el índice de pandas). `gender`: M/F, `is_fraud`: 0/1, `dob`: YYYY-MM-DD, fecha transacción ISO o `YYYY-MM-DD HH:mm:ss`; sin zona se asume Colombia. Los montos se interpretan **ya en COP**, sin conversión monetaria implícita.

```powershell
# Configurar DATASET_HMAC_KEY (secreto estable de mínimo 32 caracteres).
npm run data:historical -- "C:\datos\fraudTrain.csv"
```

Lee el archivo por streaming y lo valida por completo antes de escribir. HMAC de `cc_num` identifica al mismo cliente sintético en todas sus filas/cargas; nunca persiste/loguea tarjetas completas ni guarda el CSV. No cambiar esa clave entre cargas. No se conserva ni siquiera last4 porque no es necesario. Los comercios se deduplican por nombre/categoría/coordenadas. Para clientes legados sin `dataset_key`, se necesita una correspondencia revisada por el administrador de datos antes de volver a cargar el mismo dataset; no es seguro deducir identidad por nombre.

SHA-256 del archivo identifica la carga; su desplazamiento común en días queda persistido y se reutiliza al reintentar, aunque sea otro día. `origen=dataset` + `trans_num` evita duplicados incluso entre archivos. Cada fila se confirma atómicamente; un corte permite volver a ejecutar el mismo archivo. No eliminar ni editar el archivo entre intentos. Si la hora máxima desplazada aún es futura en Colombia, el comando rechaza la carga: ejecutarlo después de esa hora permite cumplir simultáneamente «hoy» y «sin fechas futuras» sin alterar las horas relativas.

El histórico **no invoca Python** ni inventa predicciones; queda `pendiente` con solicitud de análisis deshabilitada y alimenta todas las variables de historial. No se ofrece reanálisis de ese histórico desde el frontend.

### Trabajos y recuperación

El API devuelve 202 tras guardar transacción o importación. El worker persistente se ejecuta en el mismo proceso; activar `WORKER_ENABLED=true` en al menos una instancia. Hasta `WORKER_CONCURRENCY` clientes (1–8, por defecto 4) en paralelo, uno a la vez por cliente y orden fecha/ID. Toda la carga válida del CSV se guarda antes de habilitar su procesamiento; no hace 10.000 llamadas HTTP dentro de la petición.

Lease de cliente de 60 segundos, token de intento y confirmación condicional impiden escrituras de workers obsoletos. Reiniciar recupera pendientes al vencer el lease; errores requieren petición explícita de reanálisis. No hay transacción de BD abierta durante los 3 segundos máximos de HTTP. Una predicción exitosa, estado final, caso y auditoría se confirman juntos; un fallo nunca equivale a «Sin alerta».

Un proceso suspendido más allá de su lease puede repetir una llamada de inferencia al recuperarse, pero nunca confirmar dos predicciones/casos. Python debe ser una operación de inferencia sin efectos secundarios, idempotente por `transaccion_id`. Las nuevas cargas retroactivas no recalculan predicciones exitosas previas: el payload guardado explica el historial utilizado entonces.

## Verificación

```powershell
npm run prisma:generate
npx prisma validate --config prisma7.config.ts
npm run build
npm run lint
npm test -- --runInBand
npm run test:e2e -- --runInBand
npm run docs:generate
node test/production-smoke.cjs
```

Tests sin usar Supabase: SQL real en PGlite, servicios con repositorios simulados, mock HTTP real de Python (incluido timeout), y Supertest con JWT/Argon2 reales y BD simulada para el contrato Next.js. No se instalan servicios Python/Next.js. No se agregaron dependencias después de la petición de evitar más instalaciones; multipart utiliza Multer ya transitivo de `@nestjs/platform-express`.

## Pendiente antes de producción

- Aplicar migraciones primero en staging real y verificar Prisma/PostgreSQL, conexión SSL, backups y pool.
- Las 14 categorías de `config/categorias.json` son las etiquetas españolas del modelo; los códigos ingleses se aceptan por compatibilidad y se normalizan. El historial consulta ambos idiomas sin reescribir datos existentes. Confirmar con notebook moneda original, zona de origen, empate temporal, precisión y ventanas.
- Acordar `docs/api.md` con Python, activar una versión e integrar el endpoint real.
- Configurar CORS exacto, HTTPS y secretos aleatorios. El rate limiter es por IP en memoria (120/min; login/registro 10/min): en varias réplicas usar almacenamiento compartido y configurar proxy de confianza con el despliegue, sin confiar indiscriminadamente en `X-Forwarded-For`.
- Ajustar política de retención de auditoría/importaciones a la operación.
- Revisar dependencias con `npm audit`: el árbol actual reporta 27 avisos (6 altos, 19 moderados, 2 bajos). No se ejecutó `audit fix` ni actualizaciones mayores automáticas.
- Opcional: `npx @nestjs/observe link` para enlazar telemetría, aprobando en navegador; no está enlazada en este repo. Regla operacional sugerida: una transacción jamás confirma más de una predicción exitosa ni más de un caso.
