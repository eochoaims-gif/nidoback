# Nido — Backend (NestJS)

API REST para el frontend `nido-marketplace` (Next.js). Sustituye lo que hoy el prototipo guarda en `localStorage` e IndexedDB: cuentas, catálogo, anuncios del anunciante, verificación, planes, favoritos, notificaciones y recorridos 360°.

- **NestJS 11** + **TypeScript** (modo estricto)
- **PostgreSQL** + **Prisma 7** (cliente generado en `src/generated/prisma`, adaptador `@prisma/adapter-pg`)
- **JWT**: access token corto (Bearer) + refresh token rotativo en cookie HttpOnly
- **pnpm 10** (igual que el frontend)

> Los planes y precios son demostrativos: **no hay cobros reales**. El catálogo inicial (`n001`…`n009`) es el mismo catálogo ficticio del frontend.

## Puesta en marcha

Requisitos: Node.js 22+ y pnpm 10.

```bash
pnpm install
cp .env.example .env          # y genere JWT_ACCESS_SECRET (ver comentario en el archivo)
```

Base de datos, a elegir:

| Opción | Pasos | `DATABASE_URL` |
| --- | --- | --- |
| **Docker** | `docker compose up -d` | `postgresql://nido:nido@localhost:5432/nido?schema=public` |
| **Sin Docker** (Prisma Postgres local) | `pnpm exec prisma dev --name nido-local --detach` (muestra la URL). Después, `pnpm dev:local` la enciende junto con la API | La URL que imprime, añadiendo `&connection_limit=1` |
| PostgreSQL instalado | Cree la base `nido` | `postgresql://usuario:clave@localhost:5432/nido` |
| **Producción (Supabase)** | Es la de la web publicada; no la use para desarrollar. Pida la URL al equipo (ver «Supabase»). Ya tiene datos: no ejecute el seed. | `postgresql://…pooler.supabase.com:5432/postgres?sslmode=verify-full&sslrootcert=…&connection_limit=5` |

> `prisma dev` usa PGlite y solo admite una conexión: `connection_limit=1` se traduce al tamaño del pool de `pg` (`src/prisma/pg-pool-config.ts`); `pgbouncer` ya no hace falta en Prisma 7, pero se ignora si está. Es solo para desarrollo. Para pararla: `pnpm exec prisma dev stop nido-local`. Se apaga al reiniciar el equipo; los datos se conservan. Si al crearla sale «Port 4000 is not available», vacíe `PORT` solo para ese comando (en Git Bash: `PORT= pnpm exec prisma dev …`).
>
> **Base de producción:** es la que usa la web publicada; desarrolle siempre con una base local. La migración `split_property` y el código van juntos (ver [Publicación](docs/modelo-anuncios.md#publicación)). `pnpm prisma:deploy` solo aplica migraciones nuevas; **no** ejecute `prisma migrate reset`, `db push --force-reset` ni las pruebas e2e contra ella (las e2e se niegan). Cree las migraciones en una base local y aplíquelas aquí cuando estén revisadas. Las credenciales van solo en `.env` (no versionado); si se filtran, rótelas en Render.
>
> **Prisma 7:** la URL y el seed se configuran en `prisma.config.ts` (carga `.env` con dotenv). El cliente se genera en `src/generated/prisma` (no se versiona): `pnpm install` lo genera automáticamente y, tras cambiar el schema, `pnpm prisma:generate`. Importe los tipos y enums desde ese directorio, nunca desde `@prisma/client`. `migrate dev` ya no ejecuta `generate` ni el seed: hágalo a mano.

```bash
pnpm prisma:deploy            # aplica las migraciones (o pnpm prisma:migrate en desarrollo)
pnpm db:seed                  # planes, administrador y catálogo de demostración
pnpm start:dev                # http://localhost:4000/api/v1  ·  Swagger: /api/v1/docs  (con nido-local: pnpm dev:local)
```

| Comando | Uso |
| --- | --- |
| `pnpm start:dev` | Servidor con recarga. |
| `pnpm dev:local` | Enciende la base local `nido-local` y después el servidor con recarga. |
| `pnpm build` / `pnpm start:prod` | Compilación y ejecución de producción. |
| `pnpm typecheck` | Comprobación de tipos. |
| `pnpm lint` | ESLint, sin avisos permitidos. |
| `pnpm test` | Pruebas unitarias. |
| `pnpm test:e2e` | Pruebas de extremo a extremo contra una base de datos **solo de pruebas** (ver «Pruebas e2e»). |
| `pnpm prisma:migrate` | Crea una migración tras cambiar `prisma/schema.prisma` (luego `pnpm prisma:generate`). |
| `pnpm prisma:generate` | Regenera el cliente en `src/generated/prisma`. |
| `pnpm openapi` | Genera `openapi/nido-api.json` (Swagger). |
| `pnpm db:seed` | Seed idempotente. |
| `pnpm db:copy` | Copia los datos a otra base vacía (ver «Supabase»). |
| `pnpm storage:check` | Comprueba el almacenamiento configurado: sube, lee y borra archivos de prueba (ver «Almacenamiento de archivos»). |
| `pnpm admin:create` | Crea o promueve un administrador (ver «Administradores»). |

El seed crea el administrador con `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` (mín. 12 caracteres) y el anunciante de demostración `demo-anunciante@nido.example`, que solo admite inicio de sesión si define `SEED_DEMO_PASSWORD`.

### Anunciante de prueba

Opcional: si define `SEED_TEST_ADVERTISER_EMAIL` y `SEED_TEST_ADVERTISER_PASSWORD` (mín. 12 caracteres), `pnpm db:seed` crea un anunciante **particular, con la verificación aprobada, el correo confirmado y el plan Starter** (10 anuncios activos), sin anuncios. Sirve para probar la creación y publicación de anuncios sin pasar antes por el onboarding. Son solo datos: sus anuncios cumplen las mismas reglas (completitud, al menos una imagen, cupo del plan y aprobación de un administrador). Si la cuenta ya existe, el seed solo da por confirmado su correo. A los demás anunciantes se les sigue pidiendo confirmarlo cuando el envío de correos está encendido (ver «Correo»).

Los anuncios se aprueban en el panel de administración del frontend. Sin el frontend: abra `http://localhost:4000/api/v1/docs`, ejecute `POST /auth/login` con un administrador, pulse **Authorize** con el `accessToken`, busque el anuncio en `GET /admin/properties?status=in_review` y apruébelo con `POST /admin/properties/{id}/review` y `{ "decision": "approve" }`.

### Administradores

No existe ninguna ruta HTTP para crear administradores. Hay dos vías, ambas desde la terminal de alguien con acceso a la base:

- **El primero**: `pnpm db:seed` con `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`. Es idempotente y no sobrescribe la contraseña de un administrador que ya existe. En producción se ejecuta una vez al desplegar; después puede retirar esas variables del entorno.
- **Los siguientes** (o si prefiere no usar el seed): `pnpm admin:create`.

```bash
pnpm admin:create                                         # pregunta correo, nombre y contraseña (oculta, dos veces)
pnpm admin:create --email ana@nido.ch --name "Ana Weber"
pnpm admin:create --email ana@nido.ch --name "Ana Weber" --generate-password   # la muestra una sola vez
pnpm admin:create --email ana@nido.ch --promote           # cuenta existente → ADMIN (cierra sus sesiones)
pnpm admin:create --help
```

- **Desde el panel** (solo administradores; todas piden `password`, la contraseña de quien realiza la acción):
  - `POST /admin/admins { email, name, language?, password }` crea la cuenta sin contraseña y devuelve `inviteUrl`: un enlace de un solo uso, válido 24 h, que lleva a la página de elegir contraseña. Hay que entregarlo a la persona por un canal seguro: no se envía por correo.
  - `POST /admin/admins/:id/invitation { password }` genera otro enlace y anula el anterior, solo mientras `invitationPending` sea `true`.
  - `DELETE /admin/admins/:id { password, reason }` retira el acceso al instante: la cuenta pasa a `USER`, y una invitación sin aceptar se borra. Nadie puede retirárselo a sí mismo, así que siempre queda un administrador.
  - No se promueven cuentas existentes (`409 email_taken`): quien publica anuncios no debe poder aprobarlos.
- Un administrador necesita una contraseña de 12 caracteres como mínimo, también al cambiarla o restablecerla (`400 weak_password`, motivo `too_short`).

- La contraseña nunca va como argumento (quedaría en el historial). Para automatizar: `NIDO_ADMIN_PASSWORD` y `--yes`.
- Exige 12 caracteres como mínimo más la política general (no común, no trivial, sin nombre ni correo). Se guarda con Argon2id, igual que en la API.
- Antes de escribir muestra la base de destino (host y nombre, sin credenciales) y pide confirmación. **Compruebe que es la base que quiere** (`.env` puede apuntar a la de producción).
- Si la cuenta ya es administradora, no cambia nada. Una cuenta existente solo se promueve con `--promote` (sin tocar su contraseña).
- Código de salida: 0 si todo fue bien o no había nada que cambiar; 2 si hay un error o falta la confirmación.

## Arquitectura

```
src/
  main.ts                 Helmet, CORS, cookies, validación global, /media y Swagger
  app.module.ts           Guards globales: Throttler → JWT → Roles
  config/                 Variables de entorno validadas al arrancar
  prisma/                 PrismaService (global, adaptador pg) y configuración del pool
  generated/prisma/       Cliente de Prisma generado (no editar ni versionar)
  common/                 Decoradores (@Public, @Roles, @CurrentUser), guards, filtros, eventos de dominio
  modules/
    auth/                 Registro, login, refresh rotativo, contraseñas, exportación y borrado de la cuenta
    users/                Perfil propio
    plans/                Catálogo de planes (público) y edición (admin)
    properties/
      property-record.ts  Une y reparte el anuncio entre sus tablas
      domain/             Máquina de estados, reglas por tipo de inmueble, envío a revisión, moderación, geometría
      catalog/            Catálogo público (filtros = parámetros de URL del frontend)
      owner/              Anuncios del anunciante y sus medios
      tours/              Recorrido 360°
      admin/              Moderación
      property-expiration.scheduler.ts
    performance/          Visitas y contactos de cada anuncio
    analytics/            Analítica de administración
    reports/              Denuncias de anuncios
    orders/  payments/    Servicios, pedidos y proveedor de pagos
    favorites/            Favoritos y sincronización desde localStorage
    advertisers/          Onboarding, documentos, verificación y plan; revisión admin
    outbox/               Transactional Outbox: cola de eventos de dominio y relay con reintentos
    notifications/        Bandeja, consumidor de eventos, stream SSE, Web Push y resumen de última visita
    mail/                 Cola de correos, plantillas y verificación de la dirección
    storage/              Almacenamiento de archivos (Strategy) y políticas de subida
    admin/                Resumen, usuarios y administradores
    health/
  scripts/                Tareas de terminal: administradores, copia de datos, almacenamiento, OpenAPI
prisma/
  schema.prisma  migrations/  seed.ts  seed-data/demo-properties.json
prisma.config.ts          Configuración de la CLI de Prisma 7 (schema, migraciones, seed, URL)
```

Con `prisma dev` (PGlite) `migrate dev` no puede crear la base de sombra. Alternativa: genere el SQL comparando la BD con el schema y aplíquelo con `deploy`:

```bash
mkdir prisma/migrations/AAAAMMDDHHMMSS_nombre
pnpm exec prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script > prisma/migrations/AAAAMMDDHHMMSS_nombre/migration.sql
pnpm prisma:deploy && pnpm prisma:generate
```

### Modelo de datos de los anuncios

| Tabla | Contenido |
| --- | --- |
| `Property` | Lo que usan listados, buscador y mapa |
| `PropertyDetail` (1:1) | Textos, características y datos secundarios |
| `PropertyContact` (1:1) | Contacto del anuncio |
| `PropertyModerationLog` (1:N) | Pasos por revisión, con la nota que ve el anunciante |

El JSON de la API no refleja el reparto. Cómo leer, crear y modificar anuncios, y cómo publicar la migración: [docs/modelo-anuncios.md](docs/modelo-anuncios.md).

- **Índices:** el listado, la ficha, el mapa y administración los usan. El texto libre (ciudad, barrio) y las comodidades se comprueban sobre los anuncios publicados; con varios miles de anuncios convendrá medir y añadir índices `pg_trgm` y GIN.
- **Fechas:** `timestamptz(3)`, siempre con la conexión en UTC.

### Patrones de diseño

| Patrón | Dónde | Para qué |
| --- | --- | --- |
| **State Machine** | `properties/domain/property-status.machine.ts` | Única fuente de verdad del ciclo `draft → in_review → published → …`. Separa lo que hace el anunciante, el administrador y el sistema. |
| **Repositorio de lectura y escritura** | `properties/property-record.ts` | Único módulo que conoce el reparto del anuncio en tablas; los servicios trabajan con el anuncio completo. |
| **Strategy** | `storage/storage.provider.ts` + `LocalDiskStorage` | Cambiar a S3/R2/Cloudinary con una línea en `StorageModule`. |
| **Builder** | `catalog/catalog-query.builder.ts` | Traduce los filtros del catálogo a una consulta Prisma, probado de forma aislada. |
| **Transactional Outbox + Observer** (eventos de dominio) | `outbox/` + `common/events` + `notifications.listener.ts` | La moderación guarda el evento en la misma transacción que el cambio; el relay lo entrega a las notificaciones, que lo consumen sin acoplarse (ver «Notificaciones en tiempo real»). |
| **Policy / Specification** | `submission.policy.ts`, `property-type.rules.ts`, `verification.policy.ts` | Reglas de completitud equivalentes a las del frontend, reutilizables y con pruebas. |
| **Mapper / DTO** | `property.mapper.ts`, `user.mapper.ts` | Separa el modelo de BD de la vista pública, la del anunciante y la de administración. |
| **Guards + decoradores** | `@Public()`, `@Roles()` | Seguridad por defecto: toda ruta exige token salvo que se marque como pública. |

### Contratos compatibles con el frontend

- La API sigue el contrato del frontend (`src/services/properties/contracts.ts`): códigos en inglés para operación (`sale`, `rent`, `both`), tipo (`house`, `apartment`, `loft`, `penthouse`), comodidades (`balcony`, `pool`…) y orden (`relevance`, `newest`, `price_asc`, `price_desc`, `area_desc`). La BD guarda los valores en español; `modules/properties/contract-codes.ts` es el único punto de conversión.
- **Tipos publicables:** solo casa, apartamento, loft y penthouse. `land`/`commercial` existen en el modelo, con sus reglas de validación, pero la API no los acepta todavía.
- **Validación por tipo:** un dato que el tipo de inmueble no admite responde `422 field_not_applicable` con `details.fields`; `0`, `null` y vacío significan «sin dato».
- **Listados:** la página y el recuento se leen a la vez con `Promise.all`, sin `$transaction`: Prisma cancela las transacciones a los 5 s y, con una conexión lenta, el listado fallaba. `$transaction` queda para lo que escribe.
- `GET /properties` acepta `operation`, `city`, `area` (polígono), `bbox`, `type` (CSV), `minPrice`, `maxPrice`, `minBedrooms`, `minBathrooms`, `amenities` (CSV), `featured`, `sort`, `ids` (≤ 100), `page` y `pageSize` (≤ 100). Respuesta paginada: `{ items, total, page, pageSize, totalPages }`.
- **Ids de propiedad:** los anuncios nuevos usan UUID; el catálogo de demostración conserva ids cortos (`n001`…). Las rutas con `:id` de propiedad (administración, anunciante y favoritos) aceptan ambos formatos mediante `ParsePropertyIdPipe` y rechazan cualquier otro con `400 invalid_property_id`. Los demás ids (usuarios, medios, notificaciones) siguen exigiendo UUID.
- `GET /properties/map-points` devuelve marcadores ligeros (≤ 1000, coordenadas redondeadas) con los mismos filtros, para que el mapa no descargue fichas completas.
- `GET /me/advertiser` devuelve la forma de `AdvertiserDemoState` (más `issues`, `requiredDocuments` y `documentFiles`).
- Los planes tienen la forma de `EditablePricingPlan`; acepta los identificadores antiguos (`per_listing` → `private`).
- Las notificaciones guardan `type` + `params`, nunca texto: la interfaz las traduce como hoy.
- Todos los errores tienen la forma `{ "error": { "code", "message", "details" } }`. Para 401/403/404/429/5xx el `code` es genérico (`unauthorized`, `forbidden`, `not_found`, `rate_limited`, `server_error`) y el motivo concreto va en `details.reason` (p. ej. `EMAIL_TAKEN`, `PROPERTY_INCOMPLETE`, `PLAN_LIMIT_REACHED`); el frontend lo traduce en `Common.apiErrors`.

## Autenticación (JWT)

| Token | Dónde vive | Vida | Detalles |
| --- | --- | --- | --- |
| Access | Memoria del frontend → `Authorization: Bearer` | 15 min (`JWT_ACCESS_TTL`) | HS256, `iss`/`aud` verificados, contiene `sub`, `email`, `role`. |
| Refresh | Cookie `nido_refresh` | 30 días | Valor aleatorio opaco, **solo su hash SHA-256 en BD**. `HttpOnly`, `SameSite=Strict`, `Secure` en producción y `Path=/api/v1/auth`. |

- **Rotación:** cada `POST /auth/refresh` invalida el token usado y emite otro.
- **Detección de robo:** reutilizar un refresh ya rotado revoca toda la sesión (familia).
- **CSRF:** las rutas con cookie verifican `Origin` contra `CORS_ORIGINS`. Para iniciar sesión desde Swagger en local, la lista debe incluir también `http://localhost:4000` (ya está en `.env.example`).
- **Indicador de sesión:** junto al refresh se emite `nido_auth` (`HttpOnly`, `SameSite=Lax`, `Path=/`, valor = rol). **No es una credencial**: solo permite que `src/proxy.ts` redirija pronto a `/login` en `/dashboard` y `/admin`. La autorización real la hacen siempre los guards de la API. Con frontend y API en subdominios distintos, defina `COOKIE_DOMAIN`.
- **Contraseñas:** Argon2id (parámetros OWASP); el login tarda lo mismo exista o no el correo.
- **Fuerza bruta:** 10 intentos/min por IP en registro, login y cambio de contraseña (120/min global).
- **Recuperación de contraseña:** enlace de un solo uso con 256 bits de entropía; en BD solo su hash SHA-256. Caduca en `PASSWORD_RESET_TTL_MINUTES` (30), solo vale el último pedido, máximo uno por minuto y cuenta (5 solicitudes/min por IP). La solicitud responde igual exista o no el correo y trabaja en segundo plano (sin diferencias de tiempo). Al restablecer se cierran todas las sesiones y se avisa por correo; cambiar la contraseña con sesión invalida los enlaces pendientes. El enlace es `PASSWORD_RESET_URL` con `{locale}` del usuario y el token en el fragmento (`#token=…`), que no llega a logs ni a `Referer`. Una tarea diaria purga los enlaces usados o caducados.
- **Correo:** puerto `Mailer` con driver `log`; en producción no envía nada hasta elegir proveedor (ver «Correo»).
- **Cambio de rol:** el rol va en el access token. Cuando un comprador inicia el onboarding pasa a `ADVERTISER` y la respuesta incluye `roleChanged: true`: el frontend debe llamar a `/auth/refresh`.

### Acceso con Google

`POST /auth/google` recibe el ID token de Google Identity Services y responde como `/auth/login`. Contrato: `nido-marketplace/docs/contrato-google-y-foto.md`.

- **Configuración:** `GOOGLE_CLIENT_ID`, el mismo valor que usa el frontend. Vacío = `503 google_unavailable`. No hace falta secreto de cliente ni se guardan tokens de Google.
- **Verificación (`google-token.verifier.ts`):** firma, caducidad, emisor y que el token se emitió para Nido. Los datos de la persona salen solo del token.
- **Cuenta nueva:** correo confirmado y sin contraseña (`User.passwordHash = null`, `UserDto.hasPassword = false`). Sin `intent` y `acceptedTermsVersion` responde `409 google_signup_required`. Puede elegir contraseña con el enlace de recuperación o confirmando con Google.
- **Cuenta existente con el mismo correo:** se vincula (`User.googleSub`). Si ese correo **no estaba confirmado**, se anulan su contraseña, sus sesiones, sus enlaces y sus avisos push: pudo crearla otra persona para esperar a su dueño.
- **Confirmar la identidad (`identity-confirmation.service.ts`):** `DELETE /users/me` y `POST /auth/password` admiten `googleCredential` en lugar de la contraseña. Debe ser de la cuenta de Google vinculada (`401 google_wrong_account`) y tener menos de 10 minutos (`401 google_token_invalid`). En la contraseña solo sirve para elegir la primera (`409 password_already_set`).
- **No entran con Google:** administradores (`google_admin_not_allowed`) y cuentas bloqueadas. Una cuenta vinculada a otra cuenta de Google responde `409 google_account_mismatch`.
- **Foto:** la de Google se copia solo al crear o vincular la cuenta y si no había otra; se descarga únicamente de `*.googleusercontent.com`. Si falla, la cuenta sigue sin foto.

### Integración en el frontend (resumen)

```ts
// 1) Login / registro: guarde accessToken en memoria (no en localStorage).
const res = await fetch(`${API}/auth/login`, {
  method: "POST",
  credentials: "include",               // recibe la cookie de refresco
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email, password }),
});

// 2) Peticiones autenticadas.
fetch(`${API}/me/favorites`, { headers: { Authorization: `Bearer ${accessToken}` } });

// 3) Ante un 401 (o al cargar la app): renovar y reintentar una vez.
await fetch(`${API}/auth/refresh`, { method: "POST", credentials: "include" });
```

Tras el primer login, envíe `POST /me/favorites/sync` con los ids de `nido:favorites:v1` para conservar los favoritos guardados en el navegador.

## Endpoints

Prefijo `/api/v1`. Documentación interactiva en `/api/v1/docs` (desactivada en producción).

**Archivo Swagger / OpenAPI:** `pnpm openapi` genera `openapi/nido-api.json` sin arrancar el servidor ni conectar a la BD. Impórtelo en Postman, Insomnia o https://editor.swagger.io. Para probar rutas protegidas: llame a `POST /auth/login`, copie `accessToken` y úselo como Bearer. Para otro servidor: `OPENAPI_SERVER_URL=https://api.ejemplo.ch pnpm openapi`.

**Públicos**

| Método | Ruta | Uso |
| --- | --- | --- |
| POST | `/auth/register` · `/auth/login` | Crea sesión (body con access token + cookie). |
| POST | `/auth/google` | Entra o crea la cuenta con el ID token de Google. |
| POST | `/auth/refresh` · `/auth/logout` | Rota / revoca la sesión (cookie). |
| POST | `/auth/password/forgot` | Pide un enlace de recuperación (`{ email }`). Siempre `202`, exista o no la cuenta. |
| POST | `/auth/password/reset` | Restablece con `{ token, newPassword }` → `204`; `400 invalid_reset_token` si el enlace no vale. |
| POST | `/auth/email/verify` | Confirma la dirección con el enlace recibido por correo. |
| GET | `/plans` | Planes activos (landing y onboarding). |
| GET | `/services` | Servicios activos y si se pueden comprar. |
| POST | `/payments/webhook` | Avisos firmados del proveedor de pagos. |
| GET | `/properties` | Catálogo con filtros, orden y paginación. |
| GET | `/properties/facets` | Ciudades, barrios y comodidades del catálogo publicado. |
| GET | `/properties/map-points` | Marcadores del mapa con los filtros del catálogo. |
| GET | `/properties/amenities` | Comodidades presentes en el catálogo. |
| POST | `/properties/:slug/reports` | Denuncia un anuncio publicado, con o sin sesión. |
| POST | `/properties/:slug/events` | Registra una visita o un contacto (`view`, `whatsapp`, `phone`, `email`). |
| GET | `/properties/:slug` · `/:slug/related` · `/:slug/tour` | Ficha, relacionadas y recorrido 360°. |
| GET | `/health` | Estado de la API y la BD. |

**Usuario autenticado**

| Método | Ruta | Uso |
| --- | --- | --- |
| GET | `/auth/me` · `/users/me` · PATCH `/users/me` | Perfil, región e idioma (`es`, `en`, `de-CH`, `fr`, `it`). El idioma de la cuenta es el de los correos y avisos. |
| POST · DELETE | `/users/me/avatar` | Sube o cambia la foto de perfil (campo `file`), o la quita. |
| GET · PATCH `/preferences` · POST `/verification` | `/users/me/email` | Estado de la dirección, preferencias de avisos y nuevo enlace de verificación. |
| GET · DELETE | `/users/me/export` · `/users/me` | Exporta los datos o elimina la cuenta. |
| POST | `/users/me/deletion-request` · `/users/deletion/check` · `/users/deletion/confirm` | Eliminar la cuenta con un enlace por correo. Los dos últimos no piden sesión: reciben `{ token }`. |
| POST | `/auth/password` | Cambia la contraseña (`currentPassword`) o elige la primera de una cuenta de Google (`googleCredential`), y cierra todas las sesiones. |
| GET · POST `sync` · PUT/DELETE `:propertyId` | `/me/favorites` | Favoritos. |
| GET · PATCH | `/me/advertiser` | Onboarding del anunciante (convierte al usuario en anunciante). |
| POST · GET `:kind/file` · DELETE `:kind` | `/me/advertiser/documents` | Documentos de verificación (privados). |
| POST | `/me/advertiser/verification/submit` | Envía la verificación a revisión. |
| PUT | `/me/advertiser/plan` | Selecciona plan (sin cobro). |
| GET | `/me/advertiser/quota` | Cupo de anuncios activos, con las plazas adicionales. |
| GET · `unread-count` · POST `read-all` · POST `clear-archived` · PATCH/DELETE `:id` | `/me/notifications` | Bandeja paginada (filtros `category`, `view=all|inbox|unread|archived`). |
| GET `stream` (SSE) · GET `summary` · POST `seen` · GET `push/config` · POST `push/subscribe` · POST `push/unsubscribe` | `/me/notifications` | Tiempo real, resumen desde la última visita y suscripción Web Push (ver «Notificaciones en tiempo real»). |

**Anunciante (`ADVERTISER`)**

| Método | Ruta | Uso |
| --- | --- | --- |
| GET · POST | `/advertiser/properties` | Listado paginado (filtros `status`, `q`, `sort`) y creación de borrador. |
| GET | `/advertiser/properties/summary` | KPIs: anuncios por estado, favoritos recibidos, cupo del plan. |
| GET · PUT/PATCH · DELETE | `/advertiser/properties/:id` | Ficha (forma `AdvertiserProperty` del contrato), guardado por pasos y borrado. |
| POST | `/advertiser/properties/:id/duplicate` | Copia como borrador (incluye archivos). |
| POST | `/advertiser/properties/:id/status` | Cambio de estado validado por la máquina de estados (la moderación es de administración). |
| POST | `/advertiser/properties/:id/media` | Subida (`multipart`, campo `file`; `kind=image|video|document` en el cuerpo o la query; en vídeos, `title` y `description` opcionales). |
| PATCH | `/advertiser/properties/:id/media/:mediaId` | Título y descripción de un vídeo. Contrato: [docs/contrato-videos.md](docs/contrato-videos.md). |
| POST | `/advertiser/properties/:id/media/direct-upload` · `/complete` | Subida directa de vídeos (ver su sección). |
| PUT `media/order` (`{kind, mediaIds}`) · GET `media/:mediaId/file` · DELETE `media/:mediaId` | `/advertiser/properties/:id/…` | Orden, descarga y borrado de medios. |
| GET · PUT · DELETE | `/advertiser/properties/:id/tour` | Recorrido 360° (valida el grafo de escenas). |
| GET | `/advertiser/performance` · `/properties` · `/properties/:id` | Rendimiento de los anuncios publicados (`days=7\|30\|90\|365`): conjunto, lista ordenable y detalle por canal. |
| GET | `/me/services` | Servicios que la cuenta puede comprar. |
| GET · POST · GET `:id` · POST `:id/cancel` | `/me/orders` | Pedidos propios. |

**Administración (`ADMIN`)**

| Método | Ruta | Uso |
| --- | --- | --- |
| GET | `/admin/stats` | Resumen del panel. |
| GET · GET `properties` | `/admin/analytics` | Analítica de la plataforma (`days=7\|30\|90\|365`): audiencia, actividad, revisión y ciudades; y anuncios ordenables por rendimiento. |
| GET · GET `stats` · GET `:id` · GET `:id/history` · GET `:id/media/:mediaId/file` | `/admin/properties` | Listado con filtros y orden (hasta 100 por página), recuento por estado, detalle, historial y descarga de archivos. |
| POST `:id/review` · POST `:id/status` · POST `:id/check` · PATCH `:id/highlight` | `/admin/properties` | Moderación (`approve`, `reject`, `request_changes`), pausa y reactivación, comprobación de cambios sensibles y destacados. |
| POST `bulk/preview` · POST `bulk` | `/admin/properties` | Acciones masivas por ids (100) o por filtro (500). |
| GET · GET `stats` · GET `:id` · POST `:id/resolve` | `/admin/property-reports` | Denuncias agrupadas por anuncio (`dismiss`, `uphold`, `suspend`). |
| GET · GET `:userId` · GET `:userId/documents/:kind/file` · POST `:userId/review` | `/admin/advertisers` | Verificación (`approve`, `reject`, `request_changes`, `suspend`). |
| GET `stats` · POST `bulk/plan` | `/admin/advertisers` | Recuentos por verificación, tipo y plan (admiten `q`, `kind`, `plan`, `canton`); plan para hasta 100 anunciantes, con los no admitidos en `failed`. |
| PUT `:userId/plan` | `/admin/advertisers` | Cambia el plan de un anunciante. |
| GET · POST `:id/block` · POST `:id/unblock` · DELETE `:id` | `/admin/users` | Cuentas: listado, bloqueo y eliminación. |
| GET `stats` | `/admin/users` | Recuentos de cuentas: total, por rol, activas, bloqueadas e invitaciones pendientes. |
| POST · POST `:id/invitation` · DELETE `:id` | `/admin/admins` | Administradores (ver «Administradores»). |
| GET · POST · PATCH `:id` · DELETE `:id` · POST `reset` | `/admin/plans` | Edición del catálogo de planes, incluido el máximo de vídeos por anuncio (`videosPerListing`; `null` = 3). |
| GET · POST · PATCH `:id` · DELETE `:id` | `/admin/services` | Edición de los servicios. |
| GET · GET `counts` · GET `:id` · POST `:id/activate` | `/admin/orders` | Pedidos y reintento de los cobrados sin aplicar. |
| GET | `/admin/payments/events` | Avisos recibidos del proveedor de pagos. |
| GET | `/admin/security-events` | Registro de seguridad. |

## Notificaciones en tiempo real

Arquitectura por eventos: el cambio de estado produce un evento fiable, el consumidor crea la notificación en la bandeja (fuente de verdad) y la empuja a cada canal.

```
Moderación / anunciante ──(1 transacción: cambio + INSERT OutboxEvent)──► Postgres
                                                                            │ OutboxRelay (al confirmar + barrido cada 5 s,
                                                                            │ FOR UPDATE SKIP LOCKED, reintentos 2 s…10 min, 8 intentos)
                                                                            ▼
                                       NotificationsListener (idempotente: único eventId + userId)
                                                │ guarda en Notification
                         ┌──────────────────────┼───────────────────────┐
                         ▼                      ▼                       ▼
              SSE /me/notifications/stream   Web Push (VAPID)     «resolved» a los demás admins
              (pestañas abiertas, < 1 s)     (Nido cerrado)        cuando uno revisa o se retira
```

| Evento (`DomainEvents`) | Destinatario | Notificación |
| --- | --- | --- |
| `property.submitted` | Todos los administradores | `property_submitted` |
| `property.reviewed` | Dueño del anuncio (+ resuelve el aviso de los admins) | `property_accepted` / `property_rejected` / `property_changes_requested` (con `params.feedback`) |
| `property.withdrawn` | Resuelve el aviso de los admins | — |
| `property.status_changed_by_admin` | Dueño del anuncio | `property_paused` / `property_reactivated` |
| `property.reported` | Todos los administradores | `property_reported` |
| `property.sensitive_edit` | Todos los administradores | `property_sensitive_edit` |
| `property.report_resolved` | Quien denunció con su cuenta (+ resuelve el aviso de los admins) | `report_upheld` / `report_dismissed` |
| `property.expiring` | Dueño (una vez por publicación: `dedupeKey`) | `property_expiring` |
| `advertiser.verification.reviewed` | Anunciante | `verification_*` |

- **Emitir un evento nuevo:** `await this.outbox.enqueue(tx, DomainEvents.X, payload)` dentro de la transacción y `this.outbox.dispatch()` después. Los consumidores usan `@OnEvent(tipo, { suppressErrors: false })` y reciben `(payload, { eventId })`; si lanzan, el evento se reintenta, así que deben ser idempotentes. Los eventos que agotan los intentos quedan con `failedAt` (revisar `lastError`).
- **Stream SSE** (`GET /me/notifications/stream`, con `Authorization: Bearer`): eventos `sync` (contador al conectar), `notification` y `resolved`; latido cada 25 s; se cierra a los 15 min para renovar el token; con `Last-Event-ID` reenvía lo perdido. Si hay un proxy delante, no debe almacenar en búfer (`X-Accel-Buffering: no` ya se envía).
- **Varias instancias:** el relay ya es seguro con varias instancias, pero `NotificationsRealtime` reparte solo a las conexiones de su propio proceso. Con más de una instancia, sustitúyalo por Redis pub/sub o Postgres LISTEN/NOTIFY (misma interfaz `publish`/`subscribe`).
- **Web Push:** defina `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (`pnpm exec web-push generate-vapid-keys`) y `VAPID_SUBJECT`. Sin claves queda desactivado. Los textos del push están en `notifications/notification-texts.ts` (copia de `Notifications.content` del frontend). Solo se aceptan endpoints de servicios de push conocidos (evita SSRF); los caducados (404/410) se borran.
- **Última visita:** `GET /me/notifications/summary` (cambios sin leer desde `User.notificationsSeenAt`) y `POST /me/notifications/seen`.

## Seguridad (OWASP API Security Top 10 · 2023)

Controles, evidencias y carencias frente a ISO/IEC 25010: [docs/seguridad-iso25010.md](docs/seguridad-iso25010.md).

| Riesgo | Medidas |
| --- | --- |
| **API1 · Autorización a nivel de objeto (BOLA/IDOR)** | Anuncios, archivos, documentos, favoritos y notificaciones se buscan siempre filtrando por el dueño del token; un recurso ajeno responde `404` (no revela que existe). Los ids de ruta se validan (`ParseUUIDPipe`, `ParsePropertyIdPipe`). |
| **API2 · Autenticación** | Argon2id; access token JWT HS256 de 15 min con `iss`/`aud`/algoritmo fijados; refresh opaco rotado con detección de reutilización. **Cada petición contrasta el token con la BD**: si la cuenta cambió o restableció la contraseña (`tokenVersion`) o ya no existe, responde `401 session_revoked`; el rol se lee de la BD. **Bloqueo por cuenta**: 5 fallos seguidos → 15 min bloqueada, con la misma respuesta que una contraseña incorrecta (no revela qué cuentas existen); restablecer la contraseña la desbloquea. |
| **API3 · Propiedades de objeto** | `ValidationPipe` con `whitelist` + `forbidNonWhitelisted` (sin asignación masiva); las respuestas pasan por mappers que nunca incluyen hashes, direcciones privadas ni datos internos. |
| **API4 · Consumo de recursos** | Límite global 120 peticiones/min por IP; 10/min en login, registro y cambio de contraseña; 5/min en recuperación. Cuerpo JSON ≤ 100 KB (`413 payload_too_large`); subidas con tamaño y tipo real comprobados; paginación ≤ 100; mapa ≤ 1000 puntos. |
| **API5 · Autorización por función** | Guards globales JWT → Roles; las rutas de administración exigen `ADMIN` a nivel de controlador. Los `403` quedan registrados. |
| **API6 · Flujos sensibles** | Registro y recuperación limitados; la recuperación responde igual exista o no la cuenta y emite como máximo un enlace por minuto y cuenta. |
| **API8 · Configuración** | Helmet (HSTS, `nosniff`, `frame-ancestors`, `no-referrer`…), sin `X-Powered-By`, CORS con lista blanca y credenciales, Swagger desactivado en producción, errores sin detalles internos (también los de JSON mal formado). Respuestas autenticadas con `Cache-Control: no-store` y públicas con `no-cache`: la caché de SiteGround no distingue sesiones y, sin esa cabecera, serviría copias atrasadas. **En producción la API no arranca** con orígenes `http://` o `*`, un `JWT_ACCESS_SECRET` de ejemplo o URLs sin https. |
| **API9 · Inventario** | API versionada (`/api/v1`) y documentada en `openapi/nido-api.json` (`pnpm openapi`). |
| **API7 / API10** | La API no descarga URLs indicadas por el usuario. Solo llama a Cloudinary, a los servicios de Web Push y, si se configura, a Sentry. |

**Contraseñas (ASVS 2.1 / NIST 800-63B):** 8–128 caracteres, sin reglas de composición, pero se rechazan las más filtradas, las triviales (`aaaaaaaa`, `12345678`) y las que contienen el correo o el nombre del usuario (`400 weak_password`, motivos en `details.reasons`).

**Registro de seguridad (A09):** cada evento (`SECURITY_EVENTS` en `security-events.service.ts`) se escribe como una línea JSON en el logger `Security` y como una fila en `SecurityAuditLog`, que no se puede modificar ni borrar antes de 365 días. Los administradores lo consultan en `GET /admin/security-events` (filtros `event`, `userId`, `from`, `to`). Nunca incluye contraseñas ni tokens; el correo va enmascarado (`m***@dominio`) y los valores se limpian para evitar inyección en logs. Si la base falla, el evento queda en el log y la petición sigue.

**Dependencias (`pnpm audit --prod`, 18-12-2026): sin vulnerabilidades conocidas.** Prisma 7.10.1 eliminó el aviso de `deepmerge-ts`; el de `effect` (fijado a 3.20.0 por `@prisma/config`) se corrige con el override `@prisma/config>effect: ^3.22.1` de `pnpm-workspace.yaml` (misma versión mayor). Revise si sigue haciendo falta al actualizar Prisma. Quedan 6 avisos moderados solo en herramientas de desarrollo (`glob`/`minimatch` de Jest y Nest CLI).

**Pendiente para producción:** proveedor de correo real; secretos en un gestor (no en `.env`); HTTPS en el proxy; centralizar los logs `Security` y alertar sobre `refresh_token_reuse` y `account_locked`.

## Almacenamiento de archivos

Las subidas pasan siempre por la API, que valida el tipo real del archivo (firma), el tamaño y el límite por anuncio. El destino se elige con `STORAGE_DRIVER` (patrón Strategy, `src/modules/storage`), sin tocar la lógica de negocio:

| `STORAGE_DRIVER` | Fotos y vídeos (públicos) | Documentos de verificación (privados) |
| --- | --- | --- |
| `local` (por defecto) | Disco (`STORAGE_LOCAL_DIR/public`), servidos en `/media` | Disco (`STORAGE_LOCAL_DIR/private`), nunca servidos directamente |
| `cloudinary` | CDN de Cloudinary (tipo `upload`); imágenes con `f_auto,q_auto` (WebP/AVIF y calidad automática) | Cloudinary tipo `authenticated`: solo el servidor los lee (enlace de descarga privada firmado, 1 h) y los entrega tras comprobar permisos |

**Fotos de anuncios → WebP.** Se aceptan JPG, PNG, WebP y AVIF (máx. 10 MB), y antes de guardarlas el servidor (`ImageOptimizer`, con sharp) las convierte siempre a WebP con calidad 82, reduce el lado mayor a 2560 px, las endereza según la orientación EXIF y elimina todos los metadatos, ubicación GPS incluida. Rechaza las de más de 50 megapíxeles (413) y las dañadas (415). Procesa una imagen a la vez para no agotar la memoria. La respuesta y la base de datos guardan `image/webp`, el tamaño final y el nombre con `.webp`. Las fotos de perfil y las imágenes de los documentos de verificación también se guardan en WebP (estas últimas con calidad 92 y hasta 4000 px, para que se lea la letra pequeña). No se convierten los vídeos, los PDF ni los archivos ya subidos. Al ser independiente del proveedor, sirve igual para disco, Cloudinary o un futuro S3. Ajustes en `UploadPolicies.propertyImage.imageOutput`.

**Una carpeta por anuncio.** Los archivos se guardan en `properties/<id del anuncio>/images`, `/videos` y `/documents`, con nombre aleatorio (el original queda en la base de datos). Se usa el id y no el título ni la dirección, porque es estable y no revela datos en la URL. Las copias de un anuncio van a la carpeta de la copia, y al borrar un anuncio o una cuenta se quitan también las carpetas vacías. La privacidad es de cada archivo, no de la carpeta. Los documentos de verificación siguen en `verification/`. Los archivos anteriores a este cambio conservan su ruta.

Configurar Cloudinary (en `.env`, nunca en el repositorio):

```bash
STORAGE_DRIVER=cloudinary
CLOUDINARY_URL=cloudinary://<api_key>:<api_secret>@<cloud_name>   # Cloudinary → Settings → API Keys
CLOUDINARY_FOLDER=nido-dev                                          # una carpeta por entorno: nido-dev, nido-prod…
pnpm storage:check                                                  # sube, lee y borra archivos de prueba
```

- La API no arranca si falta alguna credencial o si `CLOUDINARY_URL` conserva los marcadores `<…>`.
- Use una clave de API con los permisos mínimos (subir y borrar) y otra carpeta por entorno.
- Al borrar un archivo se elimina en Cloudinary y se invalida la CDN; la URL antigua puede seguir respondiendo unos minutos desde la caché.
- Cambiar de `local` a `cloudinary` no migra los archivos ya subidos: los registros existentes siguen apuntando a su clave. Con la base compartida actual no hay archivos subidos que migrar (las fotos de demostración son URLs externas).
- Documentos de identidad: son datos personales sensibles. Antes de producción, revise la región de datos de su plan de Cloudinary o use un almacenamiento en Suiza/UE para los privados.
- El frontend debe permitir imágenes de `res.cloudinary.com` si usa `next/image` (`images.remotePatterns`).

**Fotos de perfil:** JPEG, PNG o WebP de hasta 5 MB. Se guardan en WebP 512 × 512, recortadas al centro y sin metadatos, en `avatars/<id del usuario>/` (nunca el correo ni el nombre del archivo original). Al cambiarla, quitarla o eliminar la cuenta se borra el archivo.

## Administración de propiedades

Contrato: `nido-marketplace/docs/contrato-admin-propiedades.md`. Reparto de los datos en tablas y reglas por tipo de inmueble: [docs/modelo-anuncios.md](docs/modelo-anuncios.md).

- **Cambios simultáneos:** `review` y `status` aceptan `expectedUpdatedAt`; si el anuncio cambió, `409 stale_property`. Aunque no se envíe, dos decisiones a la vez nunca se aplican las dos.
- **Quién detiene el anuncio:** `paused` es la pausa del anunciante, que él mismo reactiva al instante. Lo que detiene administración (`pause`, o bloquear o suspender la cuenta) pasa a `suspended`: el anunciante ve el motivo en `rejectionReason`, puede corregirlo y solo puede enviarlo a revisión. Un anuncio suspendido no consume cupo del plan.
- **Reactivar (`suspended` → `published`):** `409 invalid_status_transition` si el anuncio venció y `409 owner_not_active` si el anunciante está bloqueado o suspendido.
- **Suspendido y editado:** si el anunciante cambia datos o archivos después de la suspensión (`editedSinceSuspension`), administración ya no puede reactivarlo (`409 edited_since_suspension`): vuelve al catálogo pasando por revisión.
- **Cambios sensibles (`pendingCheck`):** en un anuncio publicado o pausado, cambiar el contacto público o bajar mucho el precio (umbral en `domain/sensitive-changes.ts`) no lo retira, pero lo pone en la cola `GET /admin/properties?pendingCheck=true` y avisa a administración. El precio se compara con el último aprobado o comprobado, así que varias bajadas pequeñas se suman. También cuenta cambiar el teléfono de la cuenta si el anuncio lo publica (un solo aviso para todos los afectados). Se cierra con `POST :id/check`, al aprobar o al suspender.
- **Historial (`PropertyStatusHistory`):** se escribe en la misma transacción que cada cambio de estado (anunciante, administración, bloqueo o suspensión de la cuenta y vencimiento). Empieza vacío para los anuncios anteriores. Es la auditoría interna: puede llevar motivos que el anunciante no ve.
- **Moderación (`PropertyModerationLog`):** cada paso por revisión, con la nota que ve el anunciante. La vigente es la última.
- **Acciones masivas:** una transacción y un aviso por anuncio; los que no admiten la acción vuelven en `skipped`. Con `mode: filter` hay que enviar `expectedCount` (`409 bulk_scope_changed` si cambió). Para actuar solo sobre lo que se vio: `versions` (id → `updatedAt`) en modo `ids`, o el `asOf` de la vista previa en modo `filter`; lo que cambió después se omite con `stale_property`.
- **Fechas:** un día sin hora (`2026-12-31`) se interpreta en hora suiza e incluye el día completo.

## Rendimiento de los anuncios

- **Qué se cuenta:** visitas a la ficha y contactos (WhatsApp, teléfono y correo), una vez por visitante, anuncio y día de Suiza. La tasa de contacto es visitantes que contactaron / visitas. Los favoritos son los guardados actuales, no los del periodo.
- **Qué no se cuenta:** el propio anunciante (con la sesión iniciada), administradores y bots conocidos. Son cifras orientativas: los bloqueadores restan y varias personas en la misma red con el mismo navegador cuentan como una.
- **Privacidad:** sin cookies. No se guardan IP, navegador ni usuario, solo contadores diarios (`PropertyDailyStat`). Para no contar dos veces se usa una huella HMAC con una sal aleatoria diaria, distinta por anuncio; la sal y las huellas se borran al cambiar de día.
- **Según el plan** (lo aplica la API, `performance-access.ts`): `private` o sin plan activo, totales de visitas y contactos a 7 y 30 días; `starter` añade tasa, 90 días, comparación y evolución diaria; `business` y `enterprise`, todo. Los planes creados por administración se tratan como `starter` si son mensuales y como `private` si son de pago único. Lo no incluido llega como `null`; pedirlo responde 403 `plan_feature_unavailable`.
- **Comparación:** `previous` es `null` si el periodo anterior no se midió entero. Los contadores se conservan 760 días.

## Analítica de administración

- **Audiencia:** visitas y contactos de todos los anuncios, con las mismas reglas que «Rendimiento de los anuncios».
- **Actividad:** cuentas nuevas (sin administradores), anunciantes verificados, envíos a revisión, aprobaciones y denuncias, por día de Suiza. Un anuncio enviado o aprobado dos veces cuenta dos.
- **Comparación:** `previous` es `null` si no hay registros de todo el periodo anterior; en `activity` se decide por cada indicador.
- **Revisión:** mediana de horas entre el último envío y la decisión. `pending` y `oldestPendingAt` son la cola actual, no la del periodo.
- **Repartos:** `review.decisions` suma `decided`; `review.pendingAge` reparte la cola actual por horas desde el último envío y suma `pending` (`unknown`: sin envío registrado). `audience.byOperation` y `byPropertyType` usan la operación y el tipo que el anuncio tiene hoy y solo incluyen grupos con datos.
- **Límites:** al borrar una cuenta o un anuncio, sus cifras desaparecen también del pasado.

## Servicios, pedidos y pagos

Extras de pago sueltos (destacar, ampliar la publicación, plaza adicional). Contrato completo: [docs/contrato-servicios-pagos.md](docs/contrato-servicios-pagos.md).

- **El cobro está apagado** (`PAYMENT_DRIVER=none`) hasta elegir proveedor. La migración crea tres servicios inactivos, sin precio ni duración: los define administración.
- `PaymentProvider` es el puerto del proveedor. `fake` lo simula en desarrollo y la API no arranca con él en producción.
- El aviso firmado del proveedor es lo único que marca un pedido como cobrado. El aviso, el estado y el servicio se guardan en una transacción; los avisos repetidos se ignoran.
- Si lo comprado ya no se puede aplicar, el pedido queda cobrado con `issue` y administración lo reintenta.
- Los pedidos sobreviven al borrado del anuncio y de la cuenta, sin datos personales.

## Correo

Contrato para el frontend: [docs/contrato-correo.md](docs/contrato-correo.md).

- **Apagado hasta elegir proveedor.** `MAIL_DRIVER=log` escribe los correos en la consola en desarrollo; en producción no envía ni encola nada, así que al encenderlo no salen correos atrasados.
- **Proveedor nuevo:** una clase que extiende `Mailer` (`id`, `enabled`, `send`), un caso en `mail.module.ts`, su valor en `MAIL_DRIVER` y su clave. Debe usar `idempotencyKey` si el proveedor lo admite y lanzar `PermanentMailError` cuando repetir no sirva.
- **Cola (`EmailJob`):** se encola en la misma transacción que el cambio que lo origina. Reintenta tras 1 min, 5 min, 30 min, 2 h y 6 h; lo que no sale en 48 h ya no se envía. No guarda la dirección ni el texto: se redacta al enviar. La entrega es «al menos una vez»: si el proceso cae justo después de enviar, un correo puede repetirse.
- **Correos de contraseña:** no pasan por la cola, para no guardar el enlace; se reintentan en memoria.
- **Verificación:** enlace firmado de 24 h atado a la cuenta y a la dirección. También la da restablecer la contraseña con el enlace recibido por correo, pero no el que entrega un administrador. Sin confirmar no se pueden enviar anuncios a revisión (403, `email_verification_required`); solo se exige con el envío encendido.
- **Avisos:** solo a direcciones confirmadas y según las preferencias. Las cuentas anteriores, también las de administración, no los reciben hasta confirmar la suya.

## Denuncias de anuncios

- **Envío:** `POST /properties/:slug/reports { reason, details? }`, con o sin sesión, 5 por hora e IP. `details` es obligatorio con `other`. El anunciante no puede denunciar su propio anuncio (403 `own_property`).
- **Un caso por anuncio:** todas las denuncias pendientes de un anuncio forman un caso y generan un solo aviso a administración. Se guarda una por cuenta y hasta 100 por caso.
- **Resolución:** `dismiss` (sin motivo), `uphold` (justificada, sin tocar el anuncio) o `suspend` (justificada y suspende el anuncio en la misma transacción; `note` es el motivo que ve el anunciante). `409` si otro administrador ya lo resolvió, si llegó otra denuncia (`expectedReportCount`) o si el anuncio ya no está publicado. Ninguna denuncia suspende un anuncio por sí sola.
- **Privacidad:** el anunciante nunca sabe quién denunció ni que hubo denuncias. No se guarda la IP. Con sesión, quien denuncia recibe el resultado y la denuncia se incluye en su exportación.
- **Conservación:** el caso sobrevive al borrado del anuncio y de las cuentas (sin vincularlo a ellas). Los resueltos se borran a los 365 días.

## Cuenta: exportación y eliminación (nLPD / RGPD)

- `GET /users/me/export`: descarga en JSON todos los datos de la cuenta (perfil, aceptaciones de los términos, anunciante, anuncios con sus archivos, favoritos, notificaciones y sesiones). Nunca incluye secretos. Los documentos privados aparecen sin enlace.
- **Eliminar la cuenta por correo (`account-deletion.service.ts`):** `deletion-request` envía un enlace a `{web}/{idioma}/eliminar-cuenta#token=…`. Abrirlo no borra nada (los filtros de correo abren los enlaces solos): `check` dice qué cuenta es y `confirm` la elimina, igual que `DELETE /users/me`. El enlace es de un solo uso, caduca en 60 minutos y se guarda como hash (`AccountDeletionToken`); lo anulan pedir otro, cambiar la contraseña o bloquear la cuenta (`400 invalid_deletion_token`). Uno por minuto y cinco al día (`429 email_recently_sent`). Sin proveedor de correo, `409 email_disabled`; nunca para administradores (`403 admin_account`).
- `DELETE /users/me { password }` o `{ googleCredential }`: elimina la cuenta y, en cascada, anuncios, fotos, vídeos, documentos, favoritos, notificaciones y sesiones, y borra los archivos del almacenamiento. Pide la contraseña (o una confirmación con Google) y comprueba el origen. Un administrador no puede borrarse desde aquí (403 `admin_account`).

### Aceptación de los términos

`POST /auth/register` admite `acceptedTermsVersion` (AAAA-MM-DD, la versión de los textos que mostró el frontend) y guarda una fila en `TermsAcceptance` con la hora del servidor, en la misma operación que crea la cuenta. Se incluye en la exportación y se borra con la cuenta. El campo es opcional para no romper los clientes que aún no lo envían: sin él la cuenta se crea **sin constancia**. Cuando todos lo envíen, conviene hacerlo obligatorio. Las cuentas anteriores no tienen fila.

## Subida directa de vídeos

Con `STORAGE_DRIVER=cloudinary`, los vídeos (hasta 100 MB) no pasan por la memoria de la API:

1. `POST /advertiser/properties/{id}/media/direct-upload { fileName, mimeType, size }` comprueba las reglas (anuncio editable, máximo de vídeos del plan, 3 si no fija otro, tipo y tamaño) y devuelve `upload: { url, fields, expiresAt }` y un `uploadToken`.
2. El navegador envía el archivo como `multipart/form-data` a `upload.url` con todos los `fields` y el campo `file`. La firma fija el destino, los formatos y prohíbe sobrescribir: cualquier cambio da «Invalid Signature».
3. `POST /advertiser/properties/{id}/media/direct-upload/complete { uploadToken, title?, description? }` comprueba el tamaño y el formato **reales** en Cloudinary (si no cumplen, lo borra) y añade el vídeo al anuncio.

Con almacenamiento local, el paso 1 responde 409 `direct_upload_unavailable` y el cliente usa la subida normal (`POST …/media`). Las fotos siempre van por la API, que las convierte a WebP.

## Monitorización y CI

- **Errores**: con `SENTRY_DSN` se envían a Sentry los errores 5xx y los fallos no controlados, sin datos personales. Sin la variable no se envía nada.
- **CI** (`.github/workflows/ci.yml`): en cada push y pull request ejecuta tipos, ESLint, búsqueda de secretos, pruebas unitarias, e2e (contra un PostgreSQL desechable), compilación y auditoría. En Render active *Auto-Deploy: After CI Checks Pass* para no desplegar con CI en rojo.

## IP real del cliente detrás de proxies

En producción la API confía en `TRUST_PROXY_HOPS` proxies propios (Express `trust proxy`) para obtener la IP del cliente desde `X-Forwarded-For`. Esa IP alimenta el límite de peticiones (p. ej. 10 intentos de login por minuto) y los registros de seguridad.

- Muy bajo: todos los usuarios comparten la IP de un proxy y el límite los bloquea a la vez.
- Muy alto: un cliente puede falsear su IP enviando su propio `X-Forwarded-For`.

Calibración: inicie sesión a través del frontend y compruebe la columna `ip` del último `RefreshToken`. Debe ser la IP pública del navegador, no una `10.x`/`172.x` ni la del servidor del frontend. Suba el valor de uno en uno y repita; después confirme que un `X-Forwarded-For` falso enviado por el cliente no aparece como IP.

Valor actual: **4**, porque las peticiones pasan por cuatro proxies (cada salto, medido el 19/12/2026, es la IP que se registraba con el valor anterior):

| Valor | IP registrada |
|---|---|
| 1 | Red interna de Render (`10.x`) |
| 2 | Cloudflare, delante de Render |
| 3 | Servidor del frontend en SiteGround (Google Cloud) |
| **4** | **IP pública del navegador** |

Prueba de falsificación: 12 intentos de login con un `X-Forwarded-For` distinto en cada uno reciben 429 a partir del 11.º; el límite se aplica a la IP real, no a la declarada. Si cambia el alojamiento del frontend o se quita el proxy `/api/v1`, vuelva a calibrar.

## Supabase

- **Conexión:** *Connect → Session pooler* (puerto 5432, admite IPv4 y migraciones), con `?sslmode=verify-full&sslrootcert=prisma/certs/supabase-root-2021-ca.crt&connection_limit=5`. El certificado raíz de Supabase es público y va en el repositorio; no desactive la verificación.
- **API de datos cerrada:** Supabase publica el esquema `public` en su propia API. La migración `close_public_data_api` activa la seguridad por filas y quita los permisos de `anon` y `authenticated`: solo entra el backend. Toda tabla nueva necesita `ALTER TABLE … ENABLE ROW LEVEL SECURITY` en su migración (lo comprueba `database-copy.e2e-spec.ts`).
- **Copiar los datos** a una base vacía con las migraciones aplicadas; no modifica el origen y se niega si el destino ya tiene datos:

```bash
SOURCE_DATABASE_URL=… TARGET_DATABASE_URL=… pnpm db:copy
```

- **Cambio en producción:** aplique las migraciones, detenga la API para que nadie escriba, copie, cambie `DATABASE_URL` y vuelva a arrancar. Lo escrito en la base antigua después de copiar no pasa a la nueva.
- **Zona horaria:** la base debe seguir en UTC (es el valor inicial). El pooler ignora la zona que pide la API.
- **Orden:** los datos se copian antes de aplicar `split_property`, porque `db:copy` exige el mismo esquema en las dos bases.

## Pruebas e2e

Arrancan la API completa en memoria (mismos guards, filtros, pipes, cabeceras y límites que en producción, vía `configureApp`) y la recorren con peticiones HTTP reales (`supertest`) contra PostgreSQL.

```bash
pnpm exec prisma dev --name nido-e2e --detach   # base SOLO para pruebas (otra instancia, otro puerto)
cp .env.e2e.example .env.e2e                    # E2E_DATABASE_URL con la URL anterior + &connection_limit=1
pnpm test:e2e auth live-edit                     # solo algunos archivos
pnpm test:e2e                                    # aplica las migraciones, vacía las tablas y ejecuta (varios minutos)
```

**Las pruebas VACÍAN todas las tablas de `E2E_DATABASE_URL`.** Por eso `test/e2e/setup/e2e-database.ts` se niega a ejecutarse si la URL falta, si apunta a la misma base que `DATABASE_URL` (aunque cambien usuario o parámetros) o si no es local (salvo `E2E_ALLOW_REMOTE_DB=true`, pensado para una base desechable de CI). Nunca use la base de producción.

| Archivo | Cubre |
| --- | --- |
| `auth.e2e-spec.ts` | Registro, cookies seguras, credenciales, rotación y reutilización del refresh token, CSRF, logout, cambio y recuperación de contraseña. |
| `publishing-flow.e2e-spec.ts` | Anunciante → verificación (admin) → plan → anuncio → imagen → moderación → catálogo y ficha; pausar/vender; cupo del plan; rechazo y corrección; favoritos. |
| `security.e2e-spec.ts` | OWASP: objetos ajenos (404), documentos privados, bloqueo de cuenta, JWT manipulados, 429, asignación masiva, 413/400, firma de archivos, rutas de admin, cabeceras y CORS. |
| `security-audit.e2e-spec.ts` | Auditoría: quién hizo qué, acceso solo de administración, filas inalterables, conservación y purga de sesiones caducadas. |
| `database-guard.e2e-spec.ts` | La protección anterior (no se conecta a ninguna base). |
| `account` · `terms-acceptance` | Exportación, eliminación de la cuenta y constancia de los términos. |
| `admin-properties` · `admin-lists` · `admin-plans-users` · `admin-team` | Panel: moderación y cambios simultáneos, listados, planes, usuarios y administradores. |
| `live-edit` · `property-split` · `phone-and-admin-notice` | Edición de anuncios publicados, reparto en tablas, reglas por tipo, teléfonos y WhatsApp. |
| `review-control` | Motivo visible en borrador, cambios sensibles, suspendidos editados, archivos durante el envío y acciones masivas sobre lo que se vio. |
| `account-deletion` | Eliminar la cuenta con un enlace por correo: un solo uso, caducidad, límites y cuentas excluidas. |
| `rejected-resubmit` | Reenvío de anuncios rechazados: exige cambios y avisa al moderador. |
| `performance` · `analytics` · `property-reports` | Visitas y contactos, analítica y denuncias. |
| `realtime-notifications` · `email` | Stream, outbox, Web Push, cola de correos y verificación. |
| `services-orders` · `services-orders-disabled` | Servicios, pedidos y avisos de pago, con el cobro encendido y apagado. |
| `database-copy` | Copia de datos y seguridad por filas. Necesita también `E2E_COPY_DATABASE_URL`. |

Cada archivo usa su propia instancia de la API, un buzón en memoria (`MemoryMailer`, para leer los enlaces de recuperación), un almacenamiento temporal que se borra al terminar y un límite de peticiones que se reinicia entre pruebas. Los administradores se crean directamente en la base con contraseñas aleatorias.

## Reglas de negocio

**Ciclo de vida del anuncio**

| Desde | Hacia | Quién |
| --- | --- | --- |
| draft | in_review | Anunciante (anuncio completo, verificación aprobada, plan activo y cupo disponible) |
| in_review | published · rejected | Administrador |
| in_review | draft | Administrador (pide cambios) o anunciante (retira) |
| published | paused · draft | Anunciante |
| published | suspended | Administrador, o al bloquear o suspender la cuenta |
| suspended | in_review · draft | Anunciante |
| suspended | published | Administrador (reactiva) |
| published | sold / rented | Anunciante (según la operación) |
| paused | published · draft | Anunciante |
| rejected | in_review · draft | Anunciante (para enviarlo, debe haber cambiado algo) |
| expired | draft | Anunciante |
| published · paused | expired | Sistema (tarea diaria, 03:00 Europe/Zurich) |

- En `draft`, `suspended`, `rejected` y `expired` se edita todo (`editing: "full"`).
- En `published` y `paused` (`editing: "partial"`) se guardan al instante título, precios, descripción, contacto, comodidades, características, calefacción y clase energética. Quedan en el historial como `edited`, con `changes: [{field, from, to}]` (el contacto, sin valores). `422 property_incomplete` si se vacía un dato obligatorio.
- El resto (ubicación, tipo, operación, superficies, habitaciones, planta, año y archivos) responde `409 review_required` con `details.fields`, sin guardar nada. Para cambiarlo: `published` → `draft`, editar y enviar a revisión. La lista está en `src/modules/properties/domain/live-edit.policy.ts`.
- El cupo cuenta los anuncios en `in_review`, `published` y `paused`; el límite es el del plan más las plazas adicionales vigentes.
- Los planes de pago único (`private`, 60 días) fijan `expiresAt` al aprobar; 7 días antes se notifica `property_expiring`.
- Para enviar a revisión se aplican las mismas reglas que el asistente del frontend, **más al menos 1 imagen**. La superficie obligatoria depende del tipo: `area`, o `lotArea` en terrenos.
- Si el estado del anuncio cambia mientras se sube, ordena o quita un archivo, la operación responde `409 stale_property` y no guarda nada.
- Un anuncio rechazado se reenvía sin pasar por borrador, pero no sin cambios: `409 unchanged_since_rejection` mientras `editedSinceRejection` sea `false`, también si volvió a `draft`. Cuenta cualquier cambio real de datos, archivos o recorrido virtual; guardar lo mismo no. En `in_review`, administración ve `previousRejection` (fecha y motivo) si el último dictamen fue un rechazo.
- `rejectionReason` muestra la observación de administración en `rejected`, `suspended` y `draft`, hasta que se vuelve a enviar.
- Al suspender una cuenta, sus anuncios publicados pasan a suspendidos (`suspended`).

**Archivos**

- Imágenes (JPEG, PNG, WebP, AVIF ≤ 10 MB) y vídeos (MP4, WebM, MOV ≤ 100 MB) son públicos en `/media/...`.
- Documentos del anuncio (PDF ≤ 20 MB) y de verificación (PDF/JPEG/PNG ≤ 15 MB) son **privados**: solo se descargan con su endpoint autenticado.
- Se comprueba la firma real del archivo (no solo el tipo declarado) y los nombres en disco se generan en el servidor.

**Privacidad**

- La vista pública no incluye la dirección y redondea las coordenadas (~100 m), igual que el mapa aproximado de la ficha.

## Pendiente / siguientes pasos

1. **Proveedor de correo** real (una clase y su clave; ver «Correo»).
2. **Proveedor de pagos**, precios y duración de los servicios. Los planes siguen sin cobro.
3. **Prueba de carga** con k6.
4. **Búsqueda geoespacial con PostGIS**: el filtro por polígono hoy prefiltra por caja en SQL y comprueba el polígono en memoria (hasta 5000 candidatos).
5. **Documentos privados** en un almacenamiento en Suiza/UE, si se requiere.
