# Diccionario de datos — Prisma y PostgreSQL

Describe **todos los campos** de `prisma/schema.prisma`, su propósito y quién los asigna. Es documentación de la implementación actual, no una propuesta de esquema.

- Esquema: [`prisma/schema.prisma`](../prisma/schema.prisma).
- Contrato público, permisos y ejemplos HTTP: [`api.md`](api.md).
- Configuración, migraciones e importación histórica: [`README.md`](../README.md).

## Cómo leer las tablas

`?` significa que el campo admite `null`. Si no se indica un valor por defecto, quien crea el registro debe proporcionarlo o dejarlo en `null` si es opcional.

| Tipo Prisma | Persistencia y significado |
|---|---|
| `String` | `text` en PostgreSQL, salvo los campos marcados como UUID. |
| `String @db.Uuid` | `uuid`; los identificadores con `@default(uuid())` los genera Prisma al crear el registro. |
| `Boolean` | `boolean`. |
| `Int` | `integer`. |
| `Float` | `double precision`. |
| `Decimal(15,2)` | `numeric(15,2)` para montos COP; la API los devuelve como string con dos decimales. |
| `DateTime` con `Timestamptz(3)` | Instante con precisión de milisegundos. La API lo presenta con offset colombiano `-05:00`. |
| `DateTime` con `Date` | Fecha de calendario, sin hora; se usa para fecha de nacimiento. |
| `Json` | `jsonb`; conserva estructura y valores, no espacios ni orden textual de claves. |

Los campos de **relación Prisma** (`cliente`, `transacciones`, etc.) no son columnas adicionales: permiten navegar registros mediante las claves foráneas.

## Primero: cliente, usuario, actor y operador no son lo mismo

| Concepto/campo | Qué identifica | Qué no significa |
|---|---|---|
| `Cliente.id` / `Transaccion.clienteId` | Persona **sintética del dataset** a la que pertenece la transacción y cuyo historial se consulta. | No es la cuenta que inicia sesión. |
| `Usuario.id` | Cuenta autenticable con correo, contraseña y rol. | No sustituye al cliente sintético. |
| `Usuario.clienteId` | Asociación controlada por el administrador entre una cuenta y un cliente sintético existente. | No la elige el usuario al registrarse ni al crear una transacción. |
| `actorId` | Quién inició una operación, o una identidad de sistema, según el registro. | No es una asignación para revisión ni determina la propiedad de una transacción. |
| `Caso.operadorId` | Operador que **cerró** el caso. | No representa un operador asignado mientras el caso está abierto. |
| `Transaccion.importacionId` | Lote/archivo lógico del que salió la transacción. | No identifica a una persona ni a un intento de inferencia. |

`actorId` y `operadorId` son strings de trazabilidad: **no tienen una relación/FK a `Usuario` en el esquema actual**. En cambio, `Usuario.clienteId`, `Transaccion.clienteId`, `Transaccion.comercioId` y las relaciones de predicción/caso/importación sí tienen claves foráneas.

## 1. Cliente → tabla `clientes`

Conserva los datos sintéticos originales. **Solo `lat` y `long` de este perfil se envían a Python**; el ID sirve para propiedad e historial dentro del backend.

| Campo Prisma | Columna PostgreSQL | Tipo / defecto | Propósito y quién lo asigna |
|---|---|---|---|
| `id` | `id` | UUID, PK; `uuid()` | Identificador interno estable del cliente; generado al crearlo. Todas sus transacciones referencian este ID. |
| `authUserId` | `auth_user_id` | UUID?, único | Campo **legado conservado**. No se usa para autenticar ni para asociar automáticamente las nuevas cuentas. No se borran sus valores existentes. |
| `nombre` | `nombre` | String | Nombre sintético, tomado de `first` por el importador histórico. No se envía al modelo. |
| `apellido` | `apellido` | String | Apellido sintético, tomado de `last`. No se envía al modelo. |
| `genero` | `genero` | `Genero` | Valor M/F de `gender` del dataset. No se usa en inferencia. |
| `ocupacion` | `ocupacion` | String | Ocupación sintética de `job`. No se usa en inferencia. |
| `fechaNacimiento` | `fecha_nacimiento` | Date | Fecha de `dob`, sin hora. No se usa en inferencia. |
| `ciudad` | `ciudad` | String | Ciudad sintética de `city`. No se usa en inferencia. |
| `estado` | `estado` | String | Estado/región de `state` del dataset. **No es un estado de análisis o de cuenta.** |
| `lat` | `lat` | Float | Latitud del cliente sintético; el importador valida el rango y el backend la envía como `cliente_lat`. |
| `long` | `long` | Float | Longitud del cliente sintético; se envía como `cliente_long`. |
| `datasetKey` | `dataset_key` | String?, único | **Nuevo.** HMAC-SHA256 de `cc_num` usando `DATASET_HMAC_KEY`. El importador lo usa para reutilizar al mismo cliente en todas sus transacciones/cargas, sin persistir la tarjeta. `null` permite conservar clientes legados. La clave HMAC debe permanecer estable. |
| `leaseToken` | `lease_token` | String? | **Nuevo, interno.** UUID del worker/intento autorizado temporalmente para analizar transacciones de este cliente. Lo establece y libera `AnalysisService`; no es un JWT ni una credencial del usuario. |
| `leaseUntil` | `lease_until` | Timestamptz? | **Nuevo, interno.** Vencimiento del permiso anterior: al tomarlo, hora del servidor +60 segundos. Permite recuperar trabajo si el proceso se cae. El nombre exacto es `leaseUntil`, no `leaseUltil`. |

Relaciones:

- `usuario: Usuario?`: como máximo una cuenta asociada por `Usuario.clienteId`; no añade una columna a `clientes`.
- `transacciones: Transaccion[]`: transacciones cuyo `clienteId` apunta a este cliente.

Los campos `datasetKey`, `leaseToken`, `leaseUntil` y `authUserId` se excluyen de respuestas públicas.

## 2. Comercio → tabla `comercios`

| Campo Prisma | Columna PostgreSQL | Tipo / defecto | Propósito y quién lo asigna |
|---|---|---|---|
| `id` | `id` | UUID, PK; `uuid()` | Identificador del comercio que selecciona el frontend. Generado al crear el comercio. |
| `nombre` | `nombre` | String | Nombre del comercio; el histórico lo toma de `merchant`. |
| `categoria` | `categoria` | String | Categoría exacta del catálogo. El registro manual la obtiene de este campo; el CSV de aplicación debe coincidir con ella. |
| `lat` | `lat` | Float | Latitud del comercio, enviada a Python como `comercio_lat`. |
| `long` | `long` | Float | Longitud del comercio, enviada como `comercio_long`. |
| `datasetKey` | `dataset_key` | String?, único | **Nuevo, interno.** SHA-256 de la representación JSON de `[nombre,categoría,latitud,longitud]` del comercio del dataset. Permite reutilizar un comercio con esos mismos atributos al cargar históricos. `null` conserva compatibilidad con datos legados. |

Relación `transacciones: Transaccion[]`: compras que referencian su `id`. `datasetKey` no se devuelve por la API.

El catálogo provisional de categorías está en `config/categorias.json`; no hay un enum de categorías ni un CHECK de ese catálogo en PostgreSQL. La validación la hace el backend y su paridad con el entrenamiento está pendiente.

## 3. Transaccion → tabla `transacciones`

Representa el movimiento financiero, **no** la predicción ni la revisión humana.

| Campo Prisma | Columna PostgreSQL | Tipo / defecto | Propósito y quién lo asigna |
|---|---|---|---|
| `id` | `id` | String, PK; `next_transaccion_id()` | La BD genera `TX-0000001…` con una secuencia segura ante concurrencia. No lo envía el frontend. Puede tener saltos y más de siete dígitos. |
| `clienteId` | `cliente_id` | UUID, FK | Cliente sintético propietario. En manual/app CSV lo determina o valida el backend desde la sesión; en histórico se obtiene del cliente deduplicado. |
| `comercioId` | `comercio_id` | UUID, FK | Comercio existente. En manual lo envía el frontend y el backend verifica su existencia; en histórico se resuelve al importar. |
| `monto` | `monto` | Decimal(15,2) | Importe COP, >0 y ≤500.000.000. Entrada manual/CSV validada y persistida como Decimal. No hay conversión de moneda implícita. |
| `fechaHora` | `fecha_hora` | Timestamptz; `now()` | Instante de compra. Manual: servidor. CSV: fecha validada, sin offset interpretada como Colombia. Histórico: fecha original interpretada y desplazada en días. No es la fecha de inferencia. |
| `categoria` | `categoria` | String | Copia de la categoría aplicable al movimiento. Manual: del comercio; CSV: validada contra comercio y catálogo; histórico: `category`. Se utiliza en historial e inferencia. |
| `canal` | `canal` | `CanalTransaccion` | Manual: elegido entre `fisico`, `tarjeta`, `en_linea`, `punto_de_venta`, `otro`. CSV/dataset o manual sin canal: sufijo `_net` → `en_linea`, `_pos` → `punto_de_venta`, resto → `otro`. |
| `origen` | `origen` | `OrigenTransaccion` | Procedencia: `manual`, `csv`, `dataset` o valor legado `generador`. No lo elige el usuario en el body manual. |
| `estadoAnalisis` | `estado_analisis` | `EstadoAnalisis`; `pendiente` | Estado del procesamiento: `pendiente`, `analizada` o `error`. Lo cambia el backend; no es el resultado automático ni la resolución del operador. |
| `etiquetaDataset` | `etiqueta_dataset` | Boolean? | Etiqueta original `is_fraud`: el importador convierte 0/1 a false/true. Solo referencia interna del dataset, **nunca una resolución operativa**. En compras de app normalmente es `null`; no se envía a Python ni al frontend. |
| `idOrigen` | `id_origen` | String? | Identificador original `trans_num` del histórico. Con `origen` forma una clave única que impide duplicar movimientos al reimportar. Manual/app CSV normalmente lo dejan `null`. No es el ID `TX-*` público. |
| `solicitarAnalisis` | `solicitar_analisis` | Boolean; `true` | **Nuevo, interno.** Habilita que el worker procese una transacción pendiente. **No solicita revisión a un operador.** En históricos se guarda `false`; después de éxito/error también pasa a `false`. Un reanálisis autorizado lo vuelve a `true`. |
| `intentoToken` | `intento_token` | String? | **Nuevo, interno.** UUID del intento autorizado sobre esta transacción; actualmente es el mismo token tomado en el cliente. El worker comprueba su coincidencia antes de confirmar. Se limpia al finalizar; si el proceso cae puede quedar un valor obsoleto hasta la recuperación. No es una clave de idempotencia enviada por Next.js. |
| `errorAnalisis` | `error_analisis` | String? | **Nuevo.** Código seguro del fallo, por ejemplo `ML_TIMEOUT`. Lo escribe el worker al terminar en error y lo limpia al reencolar o confirmar un éxito. No contiene stack, respuesta cruda de Python, tarjeta ni contraseña. |
| `actorId` | `actor_id` | String? | **Nuevo, interno.** Usuario que creó el movimiento manual/importado por app o solicitó su último reanálisis. El reanálisis **actualiza** este campo; el historial completo de actores queda en auditoría. El importador histórico no lo asigna a cada transacción, por lo que puede ser `null`. No define propiedad ni asignación de operador. |
| `importacionId` | `importacion_id` | UUID?, FK | **Nuevo.** Identifica el lote `Importacion` de una fila CSV o histórica. Manual: `null`. Permite obtener progreso/resultados de una carga, no identificar quién revisó el movimiento. |
| `filaImportacion` | `fila_importacion` | Int? | **Nuevo.** Número lógico de fila en el CSV, contando cabecera como 1. Vincula una transacción aceptada con la fila de origen. Manual: `null`. No es necesariamente la línea física si hay campos multilínea o líneas vacías. |

Relaciones:

| Campo | Significado |
|---|---|
| `cliente: Cliente` | Cliente propietario referenciado por `clienteId`. Borrado restringido. |
| `comercio: Comercio` | Comercio referenciado por `comercioId`. Borrado restringido. |
| `prediccion: Prediccion?` | Única predicción exitosa, si existe. No se crea una predicción para representar fallos. |
| `caso: Caso?` | Único caso de revisión, si el resultado fue sospechoso. |
| `importacion: Importacion?` | Lote referenciado por `importacionId`, si procede de importación. |

Índices y unicidad:

- PK `id`.
- Único compuesto `[origen,idOrigen]`: deduplicación histórica; admite varias compras con `idOrigen=null`.
- `[clienteId,fechaHora]`: historial y consultas por período.
- `[clienteId,categoria,fechaHora]`: historial por categoría.
- `[estadoAnalisis,solicitarAnalisis,fechaHora]`: búsqueda de trabajo pendiente.

## 4. Prediccion → tabla `predicciones`

La migración `20261122010000_critical_rule_decisions` amplía esta entidad para representar decisiones por IA o por reglas. Añade `origenDecision` (`origen_decision`, String, default `modelo`). Los registros existentes conservan su información y quedan con origen `modelo`. Una regla crítica activada confirma `Sospechosa` y abre caso sin consultar Python ni exigir versión activa. En ese origen `reglas`, `puntajeRiesgo`, `versionModelo`, `peticionModelo` y `umbralAplicado` son nullable y se guardan en SQL NULL, sin datos de IA inventados. `reglasActivadas` conserva el snapshot que explica la decisión. Un CHECK exige origen válido y coherencia: decisiones de modelo con los cuatro campos presentes; decisiones de reglas sospechosas, con esos campos nulos y al menos una crítica en el snapshot. La relación pública se sigue llamando `prediccion` y los filtros/métricas por resultado incluyen ambos orígenes.

Existe **solo tras un análisis exitoso**, por inferencia válida o por regla crítica. Sus campos explican la decisión de ese momento, sin depender de cambios posteriores del catálogo.

| Campo Prisma | Columna PostgreSQL | Tipo / defecto | Propósito y quién lo asigna |
|---|---|---|---|
| `transaccionId` | `transaccion_id` | String, PK y FK | Identifica el movimiento analizado. Ser PK garantiza como máximo una predicción por transacción. |
| `puntajeRiesgo` | `puntaje_riesgo` | Float? | Puntaje numérico finito [0,1] devuelto por Python. Null en decisiones por reglas. |
| `versionModelo` | `version_modelo` | String? | Versión devuelta por Python, coincidente con la esperada. Null en decisiones por reglas. No es FK a la configuración activa actual. |
| `peticionModelo` | `peticion_modelo` | Json? | Objeto exacto enviado a Python, interno y excluido de respuestas públicas. SQL NULL si decidió una regla crítica y no hubo petición. |
| `fechaAnalisis` | `fecha_analisis` | Timestamptz; `now()` | Instante en que se registra la predicción, no la fecha de compra. |
| `resultado` | `resultado` | String; `Sin alerta` | **Nuevo.** El servicio siempre lo asigna explícitamente: `Sospechosa` si score ≥ umbral o se activó una regla crítica; si no, `Sin alerta`. El default de BD **no representa un análisis ejecutado**. Nunca guarda `Fraude confirmado`. |
| `umbralAplicado` | `umbral_aplicado` | Float?; `0.5` | Umbral capturado para decisiones del modelo. Null cuando decide una regla crítica sin IA. |
| `reglasActivadas` | `reglas_activadas` | Json; `[]` | **Nuevo.** Snapshot de las reglas que se activaron: `id`, `nombre`, `tipo`, `parametros` y `severidad`. No son relaciones vivas a `Regla`; editar una regla no cambia esta explicación histórica. |

Relación `transaccion: Transaccion`: movimiento analizado, con borrado restringido.

Los defaults completan compatibilidad de esquema, no autorizan a crear predicciones manualmente. La migración completa resultados legados usando el supuesto de umbral 0,5; revisar ese supuesto antes de aplicar en producción.

## 5. Usuario → tabla nueva `usuarios`

| Campo Prisma | Columna PostgreSQL | Tipo / defecto | Propósito y quién lo asigna |
|---|---|---|---|
| `id` | `id` | UUID, PK; `uuid()` | Identidad de la cuenta; se utiliza como `sub` del JWT y como actor al operar. |
| `email` | `email` | String, único | Correo de inicio de sesión. Registro lo valida y normaliza a minúsculas. |
| `passwordHash` | `password_hash` | String | Hash Argon2id generado por backend/command de administrador. Nunca contraseña en claro; nunca se devuelve por API ni se copia a auditoría. |
| `rol` | `rol` | `Rol`; `USUARIO_FINAL` | Permisos de la cuenta. Registro público siempre crea U; un administrador gestiona cambios. El primer A se crea mediante comando controlado. |
| `activo` | `activo` | Boolean; `true` | Permite desactivar la cuenta. Login y validación Bearer consultan su valor; una cuenta desactivada no obtiene acceso por conservar un JWT anterior. |
| `clienteId` | `cliente_id` | UUID?, único y FK | Cliente sintético asociado por el administrador. Máximo una cuenta por cliente. En registro es `null`; pasar a O/A elimina la asociación desde el servicio administrativo. Sin cliente, U no puede registrar transacciones. |
| `creadoEn` | `creado_en` | Timestamptz; `now()` | Fecha de creación de la cuenta. |

Relación `cliente: Cliente?`: perfil sintético asociado. Es la asociación utilizada por esta implementación; no se deduce de `Cliente.authUserId`.

## 6. Regla → tabla nueva `reglas`

| Campo Prisma | Columna PostgreSQL | Tipo / defecto | Propósito y quién lo asigna |
|---|---|---|---|
| `id` | `id` | UUID, PK; `uuid()` | Identificador estable de la definición. |
| `nombre` | `nombre` | String | Nombre explicativo que configura A y que se copia al snapshot cuando la regla se activa. |
| `tipo` | `tipo` | String | Evaluador tipado admitido por la API: `MONTO_MAYOR`, `RATIO_PROMEDIO_30D_MAYOR` o `PRIMERA_CATEGORIA`. No es un enum de PostgreSQL. |
| `parametros` | `parametros` | Json | Configuración del evaluador. Para monto/ratio requiere `{"valor": número positivo}`; primera categoría usa `{}`. La API valida la forma. |
| `severidad` | `severidad` | String | `informativa`, `alta` o `critica`, validado por API. Una crítica activada confirma Sospechosa y abre caso sin llamar a Python. Altas e informativas quedan como evidencia y no omiten IA. |
| `activa` | `activa` | Boolean; `false` | Si el worker debe evaluar la regla. La administra A. No se crean reglas activas por defecto. |

No hay relación directa con `Prediccion`: se conserva un snapshot JSON de las reglas activadas, no una consulta al catálogo actual.

## 7. Configuracion → tabla nueva `configuracion`

| Campo Prisma | Columna PostgreSQL | Tipo / defecto | Propósito y quién lo asigna |
|---|---|---|---|
| `id` | `id` | Int, PK; `1` | Identifica la fila única de configuración. El CHECK SQL exige `id=1`. |
| `umbral` | `umbral` | Float; `0.5` | Umbral global [0,1], inclusive. A lo modifica; el análisis copia su valor a `Prediccion.umbralAplicado`. |

El cambio de umbral no reescribe predicciones previas.

## 8. VersionModelo → tabla nueva `versiones_modelo`

| Campo Prisma | Columna PostgreSQL | Tipo / defecto | Propósito y quién lo asigna |
|---|---|---|---|
| `version` | `version` | String, PK | Nombre de versión esperado, por ejemplo `1.0.0`, configurado por A. Debe coordinarse con el servicio Python real. |
| `activa` | `activa` | Boolean; `false` | Marca la versión que Nest espera al iniciar un intento. Activar una desactiva la anterior atómicamente. Índice parcial SQL garantiza como máximo una activa, incluso fuera de Prisma. Puede no haber ninguna. |
| `creadoEn` | `creado_en` | Timestamptz; `now()` | Fecha de registro del metadato de versión; no necesariamente fecha de entrenamiento ni de despliegue. |

Activar aquí **no despliega ni cambia el modelo en Python**. Si falta versión activa, el intento termina en `ML_NO_ACTIVE_VERSION`; si Python devuelve otra, `ML_VERSION_MISMATCH`, con discrepancia en auditoría.

## 9. Caso → tabla nueva `casos`

Es la revisión humana. **La bandeja del operador se obtiene de casos abiertos**, no de `solicitarAnalisis`.

| Campo Prisma | Columna PostgreSQL | Tipo / defecto | Propósito y quién lo asigna |
|---|---|---|---|
| `id` | `id` | UUID, PK; `uuid()` | Identificador del caso utilizado por la bandeja y la acción de cierre. |
| `transaccionId` | `transaccion_id` | String, único y FK | Transacción sospechosa que originó el caso. La unicidad impide duplicar casos para un movimiento. |
| `estado` | `estado` | String; `Abierto` | `Abierto` al confirmar sospecha; `Cerrado` tras revisión del operador. No es `EstadoAnalisis`. |
| `resolucion` | `resolucion` | String? | `null` mientras está abierto; al cerrar, `Fraude confirmado` o `Falso positivo`. No sustituye `Prediccion.resultado`. |
| `comentario` | `comentario` | String? | Explicación humana del cierre. O debe enviar texto recortado no vacío, máximo 2000 caracteres por API. No se copia el comentario a auditoría. |
| `operadorId` | `operador_id` | String? | ID de la cuenta O que cerró el caso, obtenido de su sesión. Antes del cierre es `null`; no hay asignación previa de operador. |
| `revisadoEn` | `revisado_en` | Timestamptz? | Fecha de cierre asignada por el servidor. `null` antes de revisión. |
| `creadoEn` | `creado_en` | Timestamptz; `now()` | Fecha de apertura automática del caso. |

Relación `transaccion: Transaccion`: movimiento sospechoso, con borrado restringido. Índice sobre `estado` para bandeja.

El servicio actualiza condicionalmente `estado=Abierto`: dos cierres concurrentes producen un éxito y un conflicto. Un trigger SQL impide cualquier modificación posterior de un caso cerrado, incluida su reapertura. A no puede cerrar casos por la API: la ruta admite exclusivamente O.

## 10. Auditoria → tabla nueva `auditoria`

| Campo Prisma | Columna PostgreSQL | Tipo / defecto | Propósito y quién lo asigna |
|---|---|---|---|
| `id` | `id` | UUID, PK; `uuid()` | Identificador de un evento de auditoría. |
| `actorId` | `actor_id` | String | Cuenta o identidad de sistema que se atribuye al evento. Ejemplos: UUID del usuario, `sistema`, `sistema:historico`, `sistema:bootstrap`. El backend lo fija, no el body público. |
| `accion` | `accion` | String | Operación registrada: por ejemplo `transaccion.creacion`, `transaccion.analisis`, `transaccion.analisis_error`, `caso.cierre` o `umbral.configuracion`. |
| `elemento` | `elemento` | String | ID/referencia del recurso afectado: transacción, importación, usuario, caso o `configuracion:1`. Es referencia polimórfica de trazabilidad, no FK a una sola tabla. |
| `detalles` | `detalles` | Json; `{}` | Metadatos controlados por backend: conteos, resultado, umbral o discrepancia de versión. No almacenar contraseñas, JWT, tarjetas completas ni filas CSV originales. |
| `fecha` | `fecha` | Timestamptz; `now()` | Instante del evento. Tiene índice para consultas por período. |

La API solo permite lectura a A y presenta `actorId` con el nombre **`actor`**. Ese alias es de respuesta, no una columna nueva.

Un análisis exitoso se audita con el actor de la transacción o `sistema` si es `null`; el fallo de análisis se audita como `sistema`. Por tanto, «actor» no significa que esa persona haya ejecutado manualmente el algoritmo.

## 11. Importacion → tabla nueva `importaciones`

Representa una carga lógica, no una predicción. Agrupa transacciones y conserva el progreso y los rechazos de validación.

| Campo Prisma | Columna PostgreSQL | Tipo / defecto | Propósito y quién lo asigna |
|---|---|---|---|
| `id` | `id` | UUID, PK; `uuid()` | ID del trabajo/lote, devuelto por el API de carga y referenciado desde sus transacciones. |
| `actorId` | `actor_id` | String | Usuario que subió el CSV de app o `sistema:historico` en el comando histórico. Se utiliza para autorizar consultas de cargas propias; no se expone con ese nombre en la respuesta pública. |
| `tipo` | `tipo` | String; `app` | Flujo de importación: `app` para el frontend o `historico` para el comando separado. |
| `estado` | `estado` | String; `pendiente` | App: `pendiente` mientras hay filas aceptadas pendientes de analizar; `completada` cuando ya no quedan. Histórico: pasa a completada al terminar el comando. **Completada no significa que todo se haya predicho sin errores.** |
| `total` | `total` | Int | Número de filas de datos de la carga, sin cabecera. App incluye válidas y rechazadas. Histórico cuenta las filas validadas del archivo, aunque algunas ya existan. |
| `procesadas` | `procesadas` | Int; `0` | App: contador persistido de aceptadas que llegaron a analizada/error; el GET lo recalcula desde las transacciones para no depender de un contador atrasado. Histórico: se incrementa por cada transacción nueva insertada en el lote; duplicados previamente existentes no lo incrementan. |
| `rechazadas` | `rechazadas` | Int; `0` | Filas rechazadas por **validación de CSV de app**. No cuenta errores de Python. El histórico valida el archivo antes de insertar y no usa rechazo parcial por fila. |
| `errores` | `errores` | Json; `[]` | Rechazos de validación de app con `{fila,campo,motivo}`. No guarda valores sensibles ni errores de inferencia: estos están en `Transaccion.errorAnalisis`. |
| `archivoHash` | `archivo_hash` | String?, único | SHA-256 del archivo histórico para reconocer la misma carga y recuperar su desplazamiento al reintentar. App lo deja `null`: **su CSV no se deduplica automáticamente**. No es el archivo ni el hash de la tarjeta. |
| `desplazamientoDias` | `desplazamiento_dias` | Int? | Número común de días que se suma a todas las fechas históricas para llevar la más reciente al día colombiano de la carga. Se persiste y reutiliza en reintentos; app lo deja `null`. |
| `creadoEn` | `creado_en` | Timestamptz; `now()` | Fecha de creación del lote, que no cambia al reanudar un histórico. |

Relación `transacciones: Transaccion[]`: filas aceptadas/nuevas que referencian este lote. Las filas rechazadas de app no generan `Transaccion`.

Campos **calculados de respuesta**, que no son columnas:

- `aceptadas` en POST de app: `total - rechazadas`.
- `resultados` en GET de app: conteos agrupados por `estadoAnalisis`, por ejemplo `{"analizada":8,"error":2}`.
- `procesadas` y `estado` del GET de app se recalculan; el valor persistido del lote puede estar atrasado, especialmente después de reencolar una transacción.

Para app: `total = rechazadas + procesadas + cantidad de transacciones pendientes`. Un reanálisis puede hacer que la respuesta vuelva de completada a pendiente. En histórico esa fórmula no aplica si existen duplicados de cargas anteriores: `total` cuenta filas del archivo y `procesadas` solo nuevas inserciones del lote.

## 12. Enums del esquema

| Enum | Valores exactos | Uso |
|---|---|---|
| `Genero` | `M`, `F` | Dato sintético del perfil del cliente. |
| `CanalTransaccion` | `en_linea`, `punto_de_venta`, `otro` | Canal derivado de categoría. |
| `OrigenTransaccion` | `dataset`, `manual`, `csv`, `generador` | Procedencia del movimiento; `generador` se conserva, no tiene un endpoint de creación propio. |
| `EstadoAnalisis` | `pendiente`, `analizada`, `error` | Estado del procesamiento automático. |
| `Rol` | `USUARIO_FINAL`, `OPERADOR`, `ADMINISTRADOR` | Permisos de la cuenta; nuevo enum. |

`resultado`, `resolucion`, severidad y estados de caso/importación son strings en Prisma, no enums de PostgreSQL. El backend valida sus valores; la migración agrega CHECK para resultado y coherencia de resolución/cierre. No asumir que cualquier string de cualquier tabla está protegido por un CHECK.

## 13. Ejemplo de ciclo completo: flags y tokens

### A. Compra manual o fila válida del CSV de app

1. Nest crea la transacción con `estadoAnalisis=pendiente`, `solicitarAnalisis=true`, `intentoToken=null`, `errorAnalisis=null`.
2. El worker toma el permiso del **cliente**: `leaseToken=<UUID>`, `leaseUntil=ahora+60s`. Solo un worker puede obtenerlo mientras siga vigente.
3. Se verifica que no haya otra transacción pendiente anterior de ese cliente. Se copia el token a `Transaccion.intentoToken` para autorizar ese intento concreto.
4. Se calculan variables de historial y se evalúan reglas activas. Si se cumple una crítica, se confirma Sospechosa sin IA; en otro caso se hace POST a Python **sin mantener abierta una transacción de BD durante HTTP**.
5. Ante éxito válido, una sola transacción de BD comprueba tokens y vigencia, guarda la predicción, marca analizada, abre caso si es sospechosa y escribe auditoría. Libera el lease y limpia el token de intento.
6. Ante fallo recuperable, si el intento todavía es el autorizado, se marca error con su código, deshabilita la solicitud, limpia el token y libera el lease. No se crea predicción ni caso.
7. El usuario propietario puede pedir reanálisis de un error sin predicción. Se cambia a pendiente, se habilita la solicitud y se limpian error/token; el próximo intento obtiene otro UUID. No se crea otra transacción.

| Situación | `estadoAnalisis` | `solicitarAnalisis` | `intentoToken` | `errorAnalisis` | Predicción / caso |
|---|---|---|---|---|---|
| Nueva en cola | `pendiente` | `true` | `null` | `null` | Sin predicción ni caso. |
| Intento en ejecución | `pendiente` | `true` | UUID del intento | `null` | Todavía sin éxito confirmado. |
| Éxito sin alerta | `analizada` | `false` | `null` | `null` | Una predicción; sin caso. |
| Éxito sospechoso | `analizada` | `false` | `null` | `null` | Una predicción y un caso abierto. |
| Fallo confirmado | `error` | `false` | `null` | Código seguro | Sin predicción ni caso. |
| Reanálisis encolado | `pendiente` | `true` | `null` | `null` | Continúa sin predicción ni caso hasta éxito. |
| Histórico sin inferencia | `pendiente` | `false` | `null` | `null` | Sin predicción ni caso; sí aporta historial. |

No existe un estado persistido `analizando`: un pendiente puede estar esperando o ejecutándose. El lease es un **permiso temporal guardado en BD**, no un bloqueo SQL mantenido durante toda la inferencia.

### B. Caída y alcance real de la garantía

Si un worker muere, sus tokens pueden quedar almacenados. Tras vencer `leaseUntil`, otro puede tomar el cliente y sustituir el token del intento pendiente. Un worker viejo no puede confirmar un resultado si sus permisos fueron reemplazados o ya no están vigentes para el éxito.

**Esto no garantiza exactamente una llamada HTTP a Python.** Una pausa larga del proceso, una caída o la recuperación tras vencer el lease pueden causar repetición de inferencia. Lo garantizado por tokens, confirmación atómica y claves únicas es **como máximo una predicción exitosa persistida y un caso por transacción**. Python debe ser una operación sin efectos secundarios, idempotente por `transaccion_id`.

Estos campos tampoco deduplican dos POST manuales del frontend: dos registros manuales son dos transacciones distintas. La deduplicación histórica usa `[origen,idOrigen]` y la identificación de carga usa `archivoHash`.

### C. Revisión humana

La revisión empieza cuando existe `Caso.estado=Abierto`. Solo O puede cerrarlo indicando resolución y comentario. Se fijan `operadorId` y `revisadoEn`; no se modifica el puntaje, el resultado automático ni la solicitud de inferencia. Un cierre no reabre la cola y un reanálisis no reabre un caso cerrado.

## 14. Campos internos y acceso público

El serializador de respuestas elimina recursivamente:

```text
passwordHash, etiquetaDataset, idOrigen, datasetKey, authUserId,
leaseToken, leaseUntil, intentoToken, actorId, solicitarAnalisis, peticionModelo
```

- Son datos internos; **no deben enviarse desde Next.js para controlar al worker**.
- `Auditoria.actorId` se expone únicamente en la lectura administrativa bajo el alias `actor`.
- Otros campos no se devuelven automáticamente por existir en Prisma: cada consulta aplica selección, relaciones, rol y propiedad según su endpoint. Consultar `api.md`.
- `errorAnalisis`, `estadoAnalisis`, resultado, snapshot de reglas y resolución sí permiten a la UI explicar progreso, fallos y decisiones.
- No se persisten tarjetas completas ni el CSV original. El HMAC de cliente identifica al sintético, pero también es interno y depende de un secreto estable.

## 15. Garantías añadidas mediante SQL, además de Prisma

La migración `20261122000000_fraud_backend/migration.sql` complementa el esquema:

- Función `next_transaccion_id()` y secuencia `transaccion_seq`, iniciada después del máximo `TX-*` existente.
- Índice parcial `modelo_unico_activo`: máximo una versión activa.
- CHECK de configuración única `id=1` y umbral [0,1].
- CHECK de monto y puntaje para nuevas escrituras; están `NOT VALID` para permitir revisar datos legados sin bloquear la migración.
- CHECK de los dos resultados automáticos y de coherencia de resolución/cierre.
- Trigger `caso_cerrado_inmutable`: impide editar o reabrir casos cerrados.

Esas funciones, CHECK, índice parcial y trigger **no se describen completamente mediante los campos de `schema.prisma`**; deben desplegarse con las migraciones, no sustituirlas por `db push`. Por solicitud explícita posterior a la implementación, se aplicó `20261122000000_fraud_backend` a la instancia Supabase configurada; `prisma migrate status` confirmó que no quedan migraciones pendientes.
