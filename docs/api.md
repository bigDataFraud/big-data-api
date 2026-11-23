# API de fraude — contrato v1.0.0

Para el significado interno de **cada campo del esquema**, sus columnas en PostgreSQL, relaciones y ciclo de procesamiento, ver el [diccionario de datos](data-dictionary.md). Esta guía describe el contrato HTTP: no todos los campos de Prisma se exponen al frontend.

## Next.js → NestJS

Base configurable en Next.js: `NEXT_PUBLIC_API_BASE_URL=http://localhost:3000` (solo URL pública, nunca claves de BD/JWT). Nest permite los orígenes exactos de `CORS_ORIGINS`, separados por coma; ejemplo `http://localhost:3001`. Swagger interactivo: **GET /docs**, documento **GET /docs-json**, copia versionada `docs/openapi.json`.

Todas las rutas, salvo `/`, `/health`, `/auth/register`, `/auth/login` y Swagger, exigen:

```http
Authorization: Bearer <accessToken>
Content-Type: application/json
```

Para GET omitir Content-Type; para archivo **no fijarlo** (el navegador pone boundary). No hay cookies de sesión ni refresh tokens. JWT HS256 con expiración configurable (`JWT_TTL_SECONDS`, 900 segundos por defecto). El rol y la activación se consultan en BD en cada petición, no se confía en roles del token. Ante 401 volver al login. Guardar JWT preferentemente en un BFF Next.js con cookie HttpOnly; los ejemplos lo mantienen en memoria, no en localStorage.

Roles: **U** = `USUARIO_FINAL`, **O** = `OPERADOR`, **A** = `ADMINISTRADOR`, **T** = cualquier autenticado. No hay herencia implícita: **un administrador no puede cerrar casos**.

### Tipos, fechas y errores comunes

- UUIDs de ejemplos son ilustrativos: sustituir por IDs reales. Un `:id` de importación/caso/usuario/regla es UUID; una transacción es `TX-0000001…`.
- Body JSON estricto: campos extra, `null` no permitido, tipos incorrectos → 400. Excepción explícita: `clienteId:null` al desasociar usuario.
- Montos de entrada: **number**, COP, >0 y ≤500000000, hasta dos decimales. Montos persistidos de salida: **string decimal**, ejemplo `"245.80"`; evita perder precisión en serialización. Puntaje/umbral y variables Python son number.
- Instantes de salida: ISO 8601 `America/Bogota` con `-05:00`, por ejemplo `2026-11-21T10:30:00.000-05:00`. No dependen de la zona del equipo.
- `desde=2026-11-21&hasta=2026-11-21`: incluye `[2026-11-21T00:00:00-05:00,2026-11-22T00:00:00-05:00)`. Extremos pueden omitirse. Rango invertido/fecha inválida → 400. Reportes usan fecha de transacción; auditoría usa fecha del evento.
- Paginación: `page` entero ≥1 (1), `limit` entero 1–100 (20), respuesta `{items,total,page,limit}`. Página vacía → 200 con `items:[]`. `buscar` string máximo 80.
- Listados comparten un DTO: `page,limit,buscar,desde,hasta,estado,resultado`; **solo tienen efecto los filtros expresamente indicados en cada ruta**. No enviar otros parámetros.

Errores de todas las rutas tienen el siguiente cuerpo, sin stack, secretos ni valores originales del CSV:

```json
{"statusCode":400,"message":"CLIENTE_NO_ASOCIADO: contacte al administrador"}
```

`message` puede ser string **o array de errores de validación**. Ejemplo de validación:
`{"statusCode":400,"message":["monto: ..."]}` (no depender del texto exacto).

| HTTP | Cuándo | Acción de UI |
|---|---|---|
| 400 | DTO, fecha/rango, CSV, sin cliente asociado | Mostrar message, corregir formulario o solicitar asociación |
| 401 | Sin Bearer, expirado, inválido o credenciales incorrectas | Iniciar sesión |
| 403 | Rol sin permiso | Ocultar acción y mostrar acceso denegado |
| 404 | No existe o no pertenece al cliente autenticado | Mostrar no encontrado; no revelar otro cliente |
| 409 | Email/cliente duplicado, reanálisis no permitido, caso cerrado | Refrescar recurso y evitar repetir acción |
| 413 | CSV >5 MiB | Reducir archivo |
| 429 | 120 peticiones/min/IP; auth 10/min/IP por ruta | Respetar Retry-After |
| 500 | Error interno/BD | Mensaje genérico; no asumir que se confirmó la operación |

Éxitos sin body no se usan. POST registro/regla: 201. POST login/cierre: 200. POST transacción/importación/reanálisis: 202. Otras lecturas/cambios: 200.

### Estados que la UI debe distinguir

```json
{
  "estadoAnalisis": "analizada",
  "prediccion": {
    "puntajeRiesgo": 0.92,
    "resultado": "Sospechosa",
    "umbralAplicado": 0.5,
    "versionModelo": "1.0.0",
    "reglasActivadas": []
  },
  "caso": {
    "estado": "Cerrado",
    "resolucion": "Falso positivo"
  }
}
```

1. `estadoAnalisis`: `pendiente`, `analizada`, `error`; no es una clasificación.
2. `prediccion.resultado`: `Sospechosa` o `Sin alerta`; `prediccion:null` si no se ha analizado o hubo error.
3. `caso.estado`: `Abierto`/`Cerrado`; `resolucion:null`, `Fraude confirmado` o `Falso positivo`. Una resolución no reemplaza el resultado automático.

## Autenticación y perfil

### POST /auth/register — público — 201

Body obligatorio exacto: `email` válido ≤254, normalizado a minúsculas; `password` string de 12–128 caracteres. **No acepta rol ni cliente**.

```http
POST /auth/register
Content-Type: application/json

{"email":"persona@example.com","password":"<contraseña elegida de 12+ caracteres>"}
```
```json
{"id":"bde20662-deb5-43fd-852f-1db6a814c5e1","email":"persona@example.com","rol":"USUARIO_FINAL","clienteId":null}
```

400 validación, 409 correo ya existe. No devuelve token: continuar con login. No permite crear transacciones hasta que A asocie un cliente sintético.

### POST /auth/login — público — 200

Mismo body/tipos que registro. Ejemplo:
`{"email":"persona@example.com","password":"<contraseña elegida de 12+ caracteres>"}`.

```json
{"accessToken":"eyJ...","expiresIn":900,"tokenType":"Bearer"}
```

401 tanto para correo desconocido como contraseña incorrecta/cuenta desactivada: `{"statusCode":401,"message":"Credenciales inválidas"}`. Ambas rutas verifican Argon2, incluida una contraseña dummy cuando no existe cuenta. Guardar `accessToken`, consultar perfil.

### GET /auth/me — T — 200

Sin body/query. Ejemplo `GET /auth/me` con Bearer:

```json
{
  "id":"bde20662-deb5-43fd-852f-1db6a814c5e1","email":"persona@example.com","rol":"USUARIO_FINAL",
  "clienteId":"3b5026c2-eb74-40be-8792-a0f7b159f651",
  "cliente":{"id":"3b5026c2-eb74-40be-8792-a0f7b159f651","nombre":"Sintético","apellido":"Ejemplo","lat":36.08,"long":-81.18}
}
```

`cliente:null`/`clienteId:null` si no está asociado. UI decide navegación por rol y avisa si falta asociación. Nunca devuelve hash.

```ts
const BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3000';
let accessToken = ''; // En producción: preferir sesión/BFF HttpOnly de Next.js.

async function api(path: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers);
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  if (options.body && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${BASE}${path}`, { ...options, headers, cache: 'no-store' });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(
    Array.isArray(data.message) ? data.message.join('; ') : data.message
  ), { status: response.status, data });
  return data;
}
// Valores obtenidos de los inputs de formulario:
async function signUp(email: string, password: string) {
  await api('/auth/register', { method: 'POST', body: JSON.stringify({ email, password }) });
  return signIn(email, password);
}
async function signIn(email: string, password: string) {
  const session = await api('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
  accessToken = session.accessToken;
  return api('/auth/me'); // Bearer se adjunta en api().
}
```

## Comercios y transacciones

### GET /comercios — T — 200

Query efectiva: `page,limit,buscar` (nombre, no distingue mayúsculas). Sin body.
Ejemplo `GET /comercios?page=1&limit=20&buscar=tienda`:

```json
{"items":[{"id":"c48c3fb7-e66e-4bd0-9249-533dd4831a85","nombre":"Tienda","categoria":"shopping_net","lat":36.01,"long":-82.05}],"total":1,"page":1,"limit":20}
```

Usar `items[].id` como valor del selector del formulario.

### POST /transacciones — U — 202

**Un solo contrato**: body `comercioId` UUID, `monto` number COP y `canal` opcional (`fisico`, `tarjeta`, `en_linea`, `punto_de_venta`, `otro`). El canal elegido se guarda independientemente de la categoría. Si no se envía, se deriva de la categoría (en español o código inglés). Backend deriva cliente de la sesión, categoría del comercio normalizada a español, fecha/hora del servidor, origen `manual`, ID de secuencia y análisis pendiente. No admite otros campos.

```http
POST /transacciones
Authorization: Bearer <accessToken>
Content-Type: application/json

{"comercioId":"c48c3fb7-e66e-4bd0-9249-533dd4831a85","monto":245.80,"canal":"en_linea"}
```
```json
{
  "id":"TX-0000001","clienteId":"3b5026c2-eb74-40be-8792-a0f7b159f651",
  "comercioId":"c48c3fb7-e66e-4bd0-9249-533dd4831a85","monto":"245.80",
  "fechaHora":"2026-11-21T10:30:00.000-05:00","categoria":"compras en línea",
  "canal":"en_linea","origen":"manual","estadoAnalisis":"pendiente",
  "errorAnalisis":null,"importacionId":null,"filaImportacion":null,
  "prediccion":null,"caso":null,
  "comercio":{"id":"c48c3fb7-e66e-4bd0-9249-533dd4831a85","nombre":"Tienda","categoria":"shopping_net","lat":36.01,"long":-82.05}
}
```

400 monto/categoría inválida/sin cliente; 404 comercio; 409 asociación cambió durante la operación. Mostrar pendiente y consultar detalle; 202 **no garantiza** una predicción. No reintentar ciegamente POST tras un corte de red: el registro manual no tiene clave de idempotencia de frontend.

### GET /transacciones — U — 200

Query efectiva: paginación, `buscar` subcadena del ID, `estado` (`pendiente|analizada|error`), `resultado` (`Sospechosa|Sin alerta`), `desde,hasta`. Todos opcionales. Siempre filtra por cliente de sesión, nunca acepta `clienteId`.

Ejemplo `GET /transacciones?buscar=TX-000&estado=analizada&resultado=Sospechosa&desde=2026-11-21&hasta=2026-11-21&page=1&limit=20`:
`{"items":[],"total":0,"page":1,"limit":20}` si no hay coincidencias. Cada elemento, cuando existe, tiene exactamente la forma del detalle de transacción siguiente.
Los valores URL deben codificarse, por ejemplo `resultado=Sin+alerta`.

### GET /transacciones/:id — U propietario — 200

Sin body/query. Ejemplo `GET /transacciones/TX-0000001`:

```json
{
  "id":"TX-0000001","clienteId":"3b5026c2-eb74-40be-8792-a0f7b159f651",
  "comercioId":"c48c3fb7-e66e-4bd0-9249-533dd4831a85","monto":"245.80",
  "fechaHora":"2026-11-21T10:30:00.000-05:00","categoria":"shopping_net",
  "canal":"en_linea","origen":"manual","estadoAnalisis":"analizada","errorAnalisis":null,
  "importacionId":null,"filaImportacion":null,
  "prediccion":{"transaccionId":"TX-0000001","puntajeRiesgo":0.92,"versionModelo":"1.0.0",
    "fechaAnalisis":"2026-11-21T10:30:01.000-05:00","resultado":"Sospechosa","umbralAplicado":0.5,"reglasActivadas":[]},
  "caso":{"id":"5f89354c-f828-4c8c-912a-5ed58ecda070","transaccionId":"TX-0000001","estado":"Abierto",
    "resolucion":null,"comentario":null,"operadorId":null,"revisadoEn":null,"creadoEn":"2026-11-21T10:30:01.000-05:00"},
  "comercio":{"id":"c48c3fb7-e66e-4bd0-9249-533dd4831a85","nombre":"Tienda","categoria":"shopping_net","lat":36.01,"long":-82.05}
}
```

404 para ajena o inexistente. Caso sin alerta: `caso:null`. Ante fallo: `estadoAnalisis:"error"`, `prediccion:null`, `caso:null`, `errorAnalisis` un código seguro:
`ML_TIMEOUT`, `ML_HTTP_ERROR`, `ML_INVALID_RESPONSE`, `ML_UNAVAILABLE_OR_INVALID`, `ML_VERSION_MISMATCH`, `ML_NO_ACTIVE_VERSION` o `ANALYSIS_RECOVERABLE_ERROR`. Nunca presentar esos fallos como «Sin alerta».

### POST /transacciones/:id/reanalizar — U propietario — 202

Sin body/query. Ejemplo `POST /transacciones/TX-0000001/reanalizar`:
`{"id":"TX-0000001","estadoAnalisis":"pendiente"}`.

Solo pasa de error sin predicción a pendiente. 404 ajena/inexistente; 409 ya pendiente/analizada/histórica sin error. No crea otra transacción y no reabre casos. Deshabilitar botón tras 202 y volver a consultar detalle.

```ts
async function registerTransaction(comercioId: string, monto: number) {
  const t = await api('/transacciones', {
    method: 'POST', body: JSON.stringify({ comercioId, monto })
  });
  return t; // Mostrar estadoAnalisis=pendiente y guardar id.
}
const merchants = await api('/comercios?page=1&limit=20');
// Al elegir un comercio:
// const t = await registerTransaction(merchants.items[0].id, 245.80);
async function refreshTransaction(id: string) {
  return api(`/transacciones/${encodeURIComponent(id)}`);
}
async function retryTransaction(id: string) {
  return api(`/transacciones/${encodeURIComponent(id)}/reanalizar`, { method: 'POST' });
}
const query = new URLSearchParams({
  buscar: 'TX-', resultado: 'Sospechosa', estado: 'analizada',
  desde: '2026-11-21', hasta: '2026-11-21', page: '1', limit: '20'
});
// await api(`/transacciones?${query}`);
```

Para polling, usar 2–5 segundos mientras esté pendiente, cancelar al desmontar la pantalla y hacer backoff ante 429/errores. No hay SSE ni WebSocket.

## Importación CSV de la aplicación

### POST /transacciones/importaciones — U — 202

`multipart/form-data`, campo **`archivo`**, un solo archivo, sin campos extra, hasta **5 MiB / 10.000 filas de datos**, CSV UTF-8 (BOM opcional), separador coma. Requiere exactamente estas cinco columnas (orden indiferente):

```csv
cliente_id,comercio_id,fecha_hora,monto,categoria
3b5026c2-eb74-40be-8792-a0f7b159f651,c48c3fb7-e66e-4bd0-9249-533dd4831a85,2020-11-21T10:30:00-05:00,245.80,shopping_net
3b5026c2-eb74-40be-8792-a0f7b159f651,c48c3fb7-e66e-4bd0-9249-533dd4831a85,2020-11-21T11:30:00,15.20,shopping_net
```

Todas las filas deben pertenecer al cliente de la sesión; no admite importar para otro cliente, aun si existe. Comercio existente y su categoría deben coincidir tras normalizar al español: `shopping_net` y `compras en línea` son equivalentes. Se guardan las categorías nuevas en español. Monto sin separador de miles, hasta dos decimales. Fecha ISO con segundos, offset opcional: sin offset se interpreta **Colombia**. Rechaza inválidas/futuras; los ejemplos usan fechas pasadas para ser copiables.

Petición: `POST /transacciones/importaciones` con Bearer y `FormData`:

```json
{"id":"ee69f84d-6683-428c-b30c-cea9095ee806","estado":"pendiente","total":2,"aceptadas":1,"rechazadas":1,
 "errores":[{"fila":3,"campo":"cliente_id","motivo":"Cliente no autorizado"}]}
```

Número de fila lógica del CSV contando cabecera como 1 (líneas vacías se omiten; no usar filas multilínea para facilitar correspondencia visual). Archivo vacío, CSV estructuralmente roto, cabeceras o >10.000 filas → 400 y no hay trabajo. >5 MiB → 413. Errores de **datos por fila** se guardan en `errores`; válidas se encolan y no se descartan por otras inválidas. Todas inválidas → 202 `completada` sin transacciones.

No se conserva el CSV original. Repetir importación de app crea un trabajo nuevo (no tiene deduplicación del histórico). UI no debe reenviar automáticamente tras un timeout de red.

### GET /transacciones/importaciones/:id — U creador con cliente actual autorizado — 200

Sin query/body. Ejemplo `GET /transacciones/importaciones/ee69f84d-6683-428c-b30c-cea9095ee806`:

```json
{
  "id":"ee69f84d-6683-428c-b30c-cea9095ee806","tipo":"app","estado":"completada",
  "total":2,"procesadas":1,"rechazadas":1,
  "errores":[{"fila":3,"campo":"cliente_id","motivo":"Cliente no autorizado"}],
  "archivoHash":null,"desplazamientoDias":null,"creadoEn":"2026-11-21T10:30:00.000-05:00",
  "resultados":{"analizada":1}
}
```

`procesadas` = analizadas + errores de Python (no rechazadas en validación). `resultados` contiene solo estados con conteo >0. `total = rechazadas + procesadas + pendientes`. `completada` significa sin pendientes, **no** que todas tuvieron éxito. Después de un reanálisis puede volver a pendiente al consultar. 404 si no es del creador. UI muestra errores de validación y resumen, luego consulta filas.

### GET /transacciones/importaciones/:id/filas — U creador con cliente actual autorizado — 200

Query efectiva `page,limit`. Ejemplo `GET /transacciones/importaciones/ee69f84d-6683-428c-b30c-cea9095ee806/filas?page=1&limit=20`:

```json
{"items":[{"id":"TX-0000002","filaImportacion":2,"estadoAnalisis":"error","errorAnalisis":"ML_TIMEOUT","prediccion":null}],"total":1,"page":1,"limit":20}
```

Solo filas aceptadas (las rechazadas están en `errores` del trabajo). Resultado exitoso incluye `prediccion:{"resultado":"Sin alerta"}`. 404 trabajo ajeno/inexistente. Abrir transacción para detalles o reanálisis.

```ts
async function importCsv(file: File) {
  const form = new FormData();
  form.append('archivo', file);
  return api('/transacciones/importaciones', { method: 'POST', body: form });
}
async function importProgress(id: string) {
  const job = await api(`/transacciones/importaciones/${id}`);
  const rows = await api(`/transacciones/importaciones/${id}/filas?page=1&limit=20`);
  return { job, rows };
}
// const job = await importCsv(fileInput.files[0]);
// Repetir importProgress(job.id) con backoff hasta completada.
```

## Alertas y revisión

### GET /casos — O — 200

Query efectiva `page,limit,buscar` (ID transacción), `desde,hasta` (fecha transacción). Solo casos **Abierto**, primero decisiones por reglas críticas (puntaje null), luego riesgo descendente, desempate por ID de caso.
Ejemplo `GET /casos?page=1&limit=20&desde=2026-11-21&hasta=2026-11-21`:
`{"items":[],"total":0,"page":1,"limit":20}` si no hay casos abiertos para el período. Cuando existen, cada elemento tiene la forma del detalle siguiente, sin `transaccion.cliente`.

### GET /casos/:id — O — 200

Sin query/body. Ejemplo `GET /casos/5f89354c-f828-4c8c-912a-5ed58ecda070`:

```json
{
  "id":"5f89354c-f828-4c8c-912a-5ed58ecda070","transaccionId":"TX-0000001","estado":"Abierto",
  "resolucion":null,"comentario":null,"operadorId":null,"revisadoEn":null,"creadoEn":"2026-11-21T10:30:01.000-05:00",
  "transaccion":{
    "id":"TX-0000001","clienteId":"3b5026c2-eb74-40be-8792-a0f7b159f651","comercioId":"c48c3fb7-e66e-4bd0-9249-533dd4831a85",
    "monto":"245.80","fechaHora":"2026-11-21T10:30:00.000-05:00","categoria":"shopping_net","canal":"en_linea",
    "origen":"manual","estadoAnalisis":"analizada","errorAnalisis":null,"importacionId":null,"filaImportacion":null,
    "cliente":{"id":"3b5026c2-eb74-40be-8792-a0f7b159f651","lat":36.08,"long":-81.18},
    "comercio":{"id":"c48c3fb7-e66e-4bd0-9249-533dd4831a85","nombre":"Tienda","categoria":"shopping_net","lat":36.01,"long":-82.05},
    "prediccion":{"transaccionId":"TX-0000001","puntajeRiesgo":0.92,"versionModelo":"1.0.0",
      "fechaAnalisis":"2026-11-21T10:30:01.000-05:00","resultado":"Sospechosa","umbralAplicado":0.5,
      "reglasActivadas":[{"id":"6e099004-7a66-48b9-9f8f-044a5192b89d","nombre":"Primera categoría",
        "tipo":"PRIMERA_CATEGORIA","parametros":{},"severidad":"critica"}]}
  }
}
```

El listado no incluye `transaccion.cliente`; el detalle sí incluye solo id/coordenadas. Snapshots de reglas no cambian al editar el catálogo. El payload exacto Python queda interno en BD; no incluye nombres ni tarjetas y no se expone por estas rutas. 404 caso inexistente.

### POST /casos/:id/cerrar — solo O — 200

Body obligatorio `resolucion`: `Fraude confirmado|Falso positivo`; `comentario` string recortado no vacío ≤2000.
Ejemplo `POST /casos/5f89354c-f828-4c8c-912a-5ed58ecda070/cerrar`:

```json
{"resolucion":"Falso positivo","comentario":"Compra verificada con el cliente"}
```
```json
{"id":"5f89354c-f828-4c8c-912a-5ed58ecda070","transaccionId":"TX-0000001","estado":"Cerrado",
 "resolucion":"Falso positivo","comentario":"Compra verificada con el cliente",
 "operadorId":"bde20662-deb5-43fd-852f-1db6a814c5e1","revisadoEn":"2026-11-21T11:00:00.000-05:00",
 "creadoEn":"2026-11-21T10:30:01.000-05:00"}
```

400 comentario/resolución; 404 inexistente; 409 ya cerrado (incluso concurrentemente); 403 U/A. Cierre inmutable, no hay endpoint de reapertura. Quitar de bandeja y conservar detalle/resolución.

```ts
const alerts = await api('/casos?page=1&limit=20');
async function reviewCase(id: string) { return api(`/casos/${id}`); }
async function closeCase(id: string, comentario: string) {
  return api(`/casos/${id}/cerrar`, {
    method: 'POST', body: JSON.stringify({ resolucion: 'Falso positivo', comentario })
  });
}
```

## Administración — exclusivamente A

Todas usan Bearer. Ninguna acepta cambiar contraseñas por HTTP. Usuarios nuevos se crean por registro y luego se administran; no hay eliminación física ni escritura de auditoría pública.

### Usuarios y asociación

Los clientes pueden crearse individualmente o proceder del histórico del dataset. Crear uno no crea ni asocia una cuenta de usuario.

| Método/ruta | Query/body exacto y ejemplo | Éxito/ejemplo |
|---|---|---|
| GET `/admin/usuarios` | `page,limit,buscar` por correo. Ej.: `/admin/usuarios?page=1&limit=20&buscar=persona` | 200 `{"items":[{"id":"bde20662-deb5-43fd-852f-1db6a814c5e1","email":"persona@example.com","rol":"USUARIO_FINAL","activo":true,"clienteId":null,"creadoEn":"2026-11-21T10:00:00.000-05:00"}],"total":1,"page":1,"limit":20}` |
| PATCH `/admin/usuarios/:id` | Al menos uno: `rol` enum U/O/A completo, `activo` boolean, `clienteId` UUID o null. Ej.: `/admin/usuarios/bde20662-deb5-43fd-852f-1db6a814c5e1`, `{"rol":"USUARIO_FINAL","clienteId":"3b5026c2-eb74-40be-8792-a0f7b159f651"}` | 200 `{"id":"bde20662-deb5-43fd-852f-1db6a814c5e1","email":"persona@example.com","rol":"USUARIO_FINAL","activo":true,"clienteId":"3b5026c2-eb74-40be-8792-a0f7b159f651"}` |

404 usuario desconocido, 400 cliente inexistente/asociar a rol distinto de U/autodegradar o autodesactivar administrador, 409 cliente ya asociado (uno a uno). Al pasar a O/A el backend elimina la asociación. UI debe confirmar el cambio de rol; actualizar perfil tras cambios.

#### Crear cliente — POST `/admin/clientes` — A — 201

Body obligatorio exacto:

```json
{
  "nombre": "Ana",
  "apellido": "Ejemplo",
  "genero": "F",
  "ocupacion": "Docente",
  "fechaNacimiento": "1990-05-20",
  "ciudad": "Bogotá",
  "estado": "Bogotá D.C.",
  "lat": 4.711,
  "long": -74.0721
}
```

Textos recortados y no vacíos: nombre/apellido/ciudad/estado máximo 120 caracteres, ocupación 200. `genero`: M/F. Fecha real `YYYY-MM-DD`, no futura en Colombia. Coordenadas number finito: lat [-90,90], long [-180,180]. No admite campos adicionales, null, IDs ni metadatos internos. 400 si los datos son inválidos, 401 sin sesión y 403 si no es administrador.

Devuelve `{"id":"UUID","nombre":"Ana","apellido":"Ejemplo","lat":4.711,"long":-74.0721}`. Creación y auditoría son atómicas; no se copian datos personales a la auditoría. No deduplica por nombre: personas distintas pueden compartirlo.

`GET /admin/clientes?page=1&limit=20&buscar=Ana` lista clientes existentes con `{"items":[{"id":"UUID","nombre":"Ana","apellido":"Ejemplo","lat":4.711,"long":-74.0721}],"total":1,"page":1,"limit":20}`. Usa el ID creado en `PATCH /admin/usuarios/:id` con `{"clienteId":"UUID"}` para asociarlo a un usuario final.

### Reglas, umbral y modelo

No se crean reglas activas por defecto ni se inventan límites de negocio. Catálogo tipado disponible para configuración explícita:

- `MONTO_MAYOR`: monto actual **>** `parametros.valor`.
- `RATIO_PROMEDIO_30D_MAYOR`: monto actual / promedio 30d **>** valor.
- `PRIMERA_CATEGORIA`: activa si `primera_vez_categoria=true`, parámetros `{}`.
- `severidad`: `informativa|alta|critica`; cualquier crítica activada decide **Sospechosa y abre caso sin consultar Python**, incluso sin versión activa. Informativas y altas se conservan como evidencia, pero no omiten el modelo ni fuerzan el resultado.
- `nombre`: string recortado 1–120. `valor` number finito >0 cuando se requiere. `activa` boolean opcional, false por defecto. Desactivar usando PUT con `activa:false`. PUT reemplaza todos los campos.

| Método/ruta | Petición de ejemplo (sin query salvo indicación) | Éxito/ejemplo |
|---|---|---|
| GET `/admin/reglas` | Sin body | 200 `[]` o array de reglas con campos del ejemplo siguiente |
| POST `/admin/reglas` | `{"nombre":"Primera categoría","tipo":"PRIMERA_CATEGORIA","parametros":{},"severidad":"critica","activa":false}` | 201 `{"id":"6e099004-7a66-48b9-9f8f-044a5192b89d","nombre":"Primera categoría","tipo":"PRIMERA_CATEGORIA","parametros":{},"severidad":"critica","activa":false}` |
| PUT `/admin/reglas/6e099004-7a66-48b9-9f8f-044a5192b89d` | `{"nombre":"Monto revisable","tipo":"MONTO_MAYOR","parametros":{"valor":1000000},"severidad":"alta","activa":true}` | 200 `{"id":"6e099004-7a66-48b9-9f8f-044a5192b89d","nombre":"Monto revisable","tipo":"MONTO_MAYOR","parametros":{"valor":1000000},"severidad":"alta","activa":true}` |
| GET `/admin/umbral` | Sin body | 200 `{"id":1,"umbral":0.5}` |
| PUT `/admin/umbral` | `{"umbral":0.5}`; number finito [0,1], ambos inclusive | 200 `{"id":1,"umbral":0.5}` |
| GET `/admin/modelos` | Sin body | 200 `[{"version":"1.0.0","activa":true,"creadoEn":"2026-11-21T10:00:00.000-05:00"}]`, inicialmente `[]` |
| PUT `/admin/modelos/activo` | `{"version":"1.0.0"}`; string recortado 1–100 | 200 `{"version":"1.0.0","activa":true,"creadoEn":"2026-11-21T10:00:00.000-05:00"}` |

400 validación, 404 regla a reemplazar inexistente. Activación crea la versión si no existe y desactiva anterior en una transacción; además hay índice único parcial en BD. Es metadato de la versión esperada, **no despliega** Python. Activar únicamente tras coordinar con Python. Discrepancia → error de integración, auditoría con versión esperada/recibida; nunca usar silenciosamente la distinta. UI refresca catálogo/configuración tras guardar.

### Auditoría y métricas

| Método/ruta | Query efectiva / ejemplo | Respuesta 200 |
|---|---|---|
| GET `/admin/auditoria` | `page,limit,buscar` sobre elemento, `desde,hasta` sobre fecha evento. Ej.: `/admin/auditoria?desde=2026-11-21&hasta=2026-11-21&page=1&limit=20` | `{"items":[{"id":"298fa3ab-97ac-434a-8569-072fc361c449","actor":"sistema","accion":"transaccion.analisis_error","elemento":"TX-0000001","detalles":{"codigo":"ML_VERSION_MISMATCH","esperada":"1.0.0","recibida":"2.0.0"},"fecha":"2026-11-21T10:30:00.000-05:00"}],"total":1,"page":1,"limit":20}` |
| GET `/admin/metricas` | `desde,hasta` sobre fecha transacción; no paginado. Ej.: `/admin/metricas?desde=2026-11-21&hasta=2026-11-21` | `{"zonaHoraria":"America/Bogota","total":1,"estados":[{"estadoAnalisis":"analizada","_count":1}],"resultados":[{"resultado":"Sospechosa","_count":1}],"casos":[{"estado":"Abierto","resolucion":null,"_count":1}],"montoTotalCOP":"245.80"}` |

Solo lectura, sin POST/PUT/PATCH/DELETE. Datos históricos participan del total/monto/estados aunque no tengan predicción. Una transacción en error no entra en resultados automáticos. Grupos vacíos se omiten. No se expone la etiqueta `is_fraud`, tampoco métricas basadas en ella. UI no debe calcular «fraude confirmado» desde puntajes.

```ts
async function associateUser(userId: string, clienteId: string) {
  return api(`/admin/usuarios/${userId}`, {
    method: 'PATCH', body: JSON.stringify({ rol: 'USUARIO_FINAL', clienteId })
  });
}
const adminUsers = () => api('/admin/usuarios?page=1&limit=20');
const syntheticClients = () => api('/admin/clientes?page=1&limit=20');
const rules = () => api('/admin/reglas');
const createRule = (body: { nombre: string; tipo: string; parametros: object; severidad: string; activa: boolean }) =>
  api('/admin/reglas', { method: 'POST', body: JSON.stringify(body) });
const replaceRule = (id: string, body: object) =>
  api(`/admin/reglas/${id}`, { method: 'PUT', body: JSON.stringify(body) });
const setThreshold = (umbral: number) =>
  api('/admin/umbral', { method: 'PUT', body: JSON.stringify({ umbral }) });
const activateModel = (version: string) =>
  api('/admin/modelos/activo', { method: 'PUT', body: JSON.stringify({ version }) });
const modelVersions = () => api('/admin/modelos');
const audit = () => api('/admin/auditoria?page=1&limit=20');
const metrics = () => api('/admin/metricas?desde=2026-11-21&hasta=2026-11-21');
```

## NestJS → Python (propuesto; servicio todavía inexistente)

URL completa de `ML_PREDICT_URL`, POST JSON, sin JWT del usuario ni datos personales. Timeout total HTTP/cuerpo: **3000 ms**; no hay retries automáticos de una respuesta fallida. Servicio puede estar caído al iniciar Nest. `fecha_hora` con offset colombiano (la especificación final de zona horaria prevalece sobre el ejemplo anterior sin offset/UTC).

```json
{
  "transaccion_id":"TX-0083726","monto":245.80,"fecha_hora":"2026-11-21T10:30:00.000-05:00",
  "categoria":"compras en línea","cliente_lat":36.08,"cliente_long":-81.18,
  "comercio_lat":36.01,"comercio_long":-82.05,"monto_promedio_30d":62.40,
  "monto_promedio_categoria":15.20,"primera_vez_categoria":false,"segundos_desde_ultima":540
}
```

Respuesta HTTP 2xx con JSON:

```json
{"transaccion_id":"TX-0083726","puntaje_riesgo":0.92,"version_modelo":"1.0.0"}
```

ID debe coincidir; puntaje **number finito** [0,1], no string/null; versión string recortado no vacío ≤100 y exactamente igual a la activa capturada para el intento. Campos extra de respuesta se ignoran. 3xx se rechaza. Errores HTTP, JSON/cuerpo inválido, timeout o discrepancia guardan `error`, no predicción/caso. Se conserva exactamente el objeto de petición (nombres/tipos/valores; JSONB no preserva espacios/orden textual), versión efectiva, score, umbral y snapshot de reglas de cada éxito.

Reglas activas se evalúan **antes** de Python. Si alguna crítica se cumple, el análisis termina con `Sospechosa` sin invocar IA, sin consultar versión activa ni umbral. Se guarda una decisión en la relación pública `prediccion` con `origenDecision:"reglas"`, `puntajeRiesgo:null`, `versionModelo:null`, `umbralAplicado:null` y snapshot de reglas activadas. No se inventan probabilidades ni versiones. Internamente `peticionModelo` es SQL NULL porque no hubo petición. Estado analizada, decisión, caso y auditoría se confirman atómicamente y conservan las protecciones de lease/token.

Ejemplo de decisión sin IA en el detalle de transacción:

```json
{
  "transaccionId": "TX-0000001",
  "origenDecision": "reglas",
  "puntajeRiesgo": null,
  "versionModelo": null,
  "resultado": "Sospechosa",
  "umbralAplicado": null,
  "fechaAnalisis": "2026-11-22T10:00:00.000-05:00",
  "reglasActivadas": [{
    "id": "6e099004-7a66-48b9-9f8f-044a5192b89d",
    "nombre": "Monto elevado",
    "tipo": "MONTO_MAYOR",
    "parametros": {"valor": 1000000},
    "severidad": "critica"
  }]
}
```

Si no hay crítica activada, se consulta Python como antes: `origenDecision:"modelo"`, puntaje/versión/umbral no nulos y resultado por `score >= umbral`. Si falla Python, queda error sin decisión ni caso. Se abre un solo caso por sospechosa; cualquier análisis exitoso, por reglas o IA, impide nuevo análisis. El frontend debe mostrar «Detectada por regla crítica» en vez de formatear null como 0% y no presentar una versión de IA inexistente. El filtro `resultado=Sospechosa` y las métricas incluyen ambos orígenes.

### Supuestos sin notebook: paridad de entrenamiento pendiente

- Catálogo de 14 etiquetas españolas en `config/categorias.json`, compatible con el servicio Python. Nuevas transacciones manuales, CSV, histórico e inferencia normalizan al español. Los registros existentes no se reescriben y pueden conservar códigos ingleses; las consultas de historial por categoría incluyen ambos idiomas.

| Categoría oficial | Código inglés aceptado por compatibilidad |
|---|---|
| entretenimiento | `entertainment` |
| alimentación y restaurantes | `food_dining` |
| gasolina y transporte | `gas_transport` |
| compras de supermercado en línea | `grocery_net` |
| compras en supermercado | `grocery_pos` |
| salud y bienestar | `health_fitness` |
| hogar | `home` |
| niños y mascotas | `kids_pets` |
| compras diversas en línea | `misc_net` |
| compras diversas en establecimientos | `misc_pos` |
| cuidado personal | `personal_care` |
| compras en línea | `shopping_net` |
| compras en establecimientos | `shopping_pos` |
| viajes | `travel` |

- Todos los montos se consideran COP, sin conversión. Las coordenadas de clientes sintéticos son sus **únicos datos personales/de perfil usados en inferencia**; no nombre, edad, ocupación, género ni tarjeta.
- Historial del mismo cliente, con cualquier origen/estado (incluido histórico sin predicción), excluyendo ID propio y **todas** las transacciones con fecha ≥ fecha evaluada. Empates no son «anteriores», aunque se importen antes.
- Ventana 30d `[t−30×86400 segundos,t)`, no mes calendario; media Decimal en PostgreSQL, convertida a number sin redondeo adicional para Python.
- Media por categoría usa todo historial previo de esa categoría, independiente de la ventana. Fallback separado: monto actual cuando no hay datos de cada promedio; primera categoría true si no hay previas en esa categoría.
- Última estrictamente anterior del mismo cliente; diferencia en segundos, puede incluir fracción de milisegundos/1000; sin historial `2592000`. Sin redondear a entero.
- Tiempo de origen del dataset no documentado: se interpreta sin offset como Colombia y se mantiene con desplazamiento entero común en días. Python debe derivar hora/día semanal de la **hora local colombiana** del offset, no de UTC.
- Ninguna regla activa ni versión se siembra por defecto. Debe acordarse la versión efectiva con el futuro servicio.

## Salud y pruebas de los contratos

`GET /` público 200 texto `Hello World!` conserva el sample existente. `GET /health` público 200 `{"status":"ok"}` solo comprueba proceso, **no es readiness de BD/Python**.

`npm run test:e2e -- --runInBand`: rutas reales Nest/Supertest, JWT/Argon2, DTOs, CORS, aislamiento/permisos y OpenAPI con BD simulada.
`npm test -- --runInBand`: mock HTTP real de Python (éxito, respuesta inválida, versión, 503 y 3s), historial, CSV, reintentos, atomicidad por servicio y migraciones/constraints en PGlite. Ver README para staging PostgreSQL real y pruebas operacionales pendientes.
