# Contrato de la API del primer flujo vertical

> **SCRUM-25** · Guía para el equipo de pruebas · 2026-12-03 · base `develop` `c3d7538`.
>
> **Fuente de verdad:** `packages/contracts/openapi.json`, generado desde los esquemas Zod (ADR-015). La API lo publica en `/docs` fuera de producción. Los tipos para el frontend están en `frontend/src/shared/api/openapi.d.ts` (ADR-025). Este documento explica lo que el OpenAPI no puede expresar y lo respalda con el código real.
>
> **Evidencia:** cada afirmación termina con `archivo:línea` (o `archivo:desde-hasta`). Los nombres cortos se resuelven en el [Apéndice B](#apéndice-b-índice-de-archivos-citados). Las líneas corresponden a `c3d7538`. Las referencias al contrato no llevan línea: se citan por módulo y por `operationId` (`packages/contracts/src/openapi/`), porque ese código cambia con frecuencia.
>
> **Estado:** la trazabilidad de la sección 13 es una **propuesta, pendiente de validación del Product Owner**. Este documento **no** afirma que producción funcione (sección 12).

## 1. Alcance y fuentes

- Cubre 14 de las 26 operaciones del OpenAPI: registro, verificación de correo, login, refresh, logout, recuperación de contraseña, perfil y administración de usuarios. Las otras 12 (parcelas, productos y subida de imágenes) están resumidas en el [Apéndice A](#apéndice-a-operaciones-fuera-del-primer-flujo).
- El backend es NestJS 11 con Prisma 7 (`docs/adr/0009-stack-backend-nestjs.md:41-44`).
- Cada operación del OpenAPI declara `operationId`, `security` (`[]` si es pública), la extensión `x-roles` (roles autorizados) y sus respuestas de error con `ErrorBody` (constructor `operation` en `packages/contracts/src/openapi/support.ts`).

Para regenerar el contrato tras cambiar un esquema Zod: `npm run generate:openapi` y `npm run check:drift` desde la raíz (`package.json:21-22`), y `npm run generate:api-types -w agroconnect-frontend` para los tipos (`frontend/package.json:24`). `check:api-types` compara contra el índice de git y falla con cambios sin confirmar (`frontend/package.json:25`).

## 2. Convenciones

| Tema | Regla | Evidencia |
| --- | --- | --- |
| Prefijo | Todas las rutas del contrato cuelgan de `/api/v1`. `/health`, `/health/ready`, `/docs` y `/docs/openapi.json` van en la raíz. | `main.ts:30-32` |
| Puerto local | 4000 por defecto. | `env.ts:26` |
| Éxito | `{ "success": true, "data": …, "message": … }`. Las operaciones 204 no devuelven cuerpo. | `responses.ts:1-9`, `AuthController.ts:150-162` |
| Error | `{ "success": false, "error": { "code", "message", "details"? }, "correlationId" }`. Los 5xx llevan mensaje genérico, sin trazas. | `all-exceptions.filter.ts:19-27`, `all-exceptions.filter.ts:109-148` |
| Códigos `error.code` | `VALIDATION_ERROR`, `EMAIL_ALREADY_EXISTS`, `DOCUMENT_ALREADY_EXISTS`, `PHONE_ALREADY_EXISTS`, `NIT_ALREADY_EXISTS`, `ROLE_NOT_FOUND`, `ROLE_NOT_ALLOWED`, `USER_ALREADY_EXISTS`, `INVALID_CREDENTIALS`, `EMAIL_NOT_VERIFIED`, `TOKEN_INVALID`, `RATE_LIMITED`, `SERVICE_UNAVAILABLE`, `NOT_FOUND`, `BAD_REQUEST`, `PAYLOAD_TOO_LARGE`, `UNAUTHORIZED`, `FORBIDDEN`, `CONFLICT`, `INTERNAL_ERROR`. | `errors.ts:10-30` |
| `correlationId` | Si el cliente envía `x-correlation-id` con el patrón `^[A-Za-z0-9._-]{1,64}$` se reutiliza; si no, se genera un UUID. Va en la cabecera `x-correlation-id` de toda respuesta y en `correlationId` del cuerpo de error. CORS expone esa cabecera al navegador. | `correlation-id.middleware.ts:19-27`, `app.setup.ts:51`, `app.setup.ts:75`, `all-exceptions.filter.ts:26` |
| Cookies de sesión | `access_token` (`Path=/api/v1`) y `refresh_token` (`Path=/api/v1/auth`), ambas `httpOnly`. En producción llevan `Secure` y `SameSite=None`; fuera de producción, `SameSite=Lax` sin `Secure`. Las respuestas nunca traen tokens en el cuerpo. | `session.ts:3-4`, `SessionCookieService.ts:42-68`, `AuthController.ts:54-65` |
| Solo cookie | El servidor lee el access token únicamente de la cookie; no acepta `Authorization`. | `session.ts:14-17`, `SessionAuthGuard.ts:26-30` |
| CSRF | Todo método distinto de GET, HEAD y OPTIONS exige `X-Requested-With: XMLHttpRequest`. Si la petición trae `Origin` (o, en su defecto, `Referer`), ese origen debe estar en `CORS_ORIGIN`; si no, 403 `FORBIDDEN`. Sin `Origin` ni `Referer` solo se exige la cabecera. | `csrf.guard.ts:6-8`, `csrf.guard.ts:30-56`, `app.module.ts:53` |
| Cliente real | `apiClient`, el cliente HTTP del frontend, envía `X-Requested-With` y `credentials: 'include'` en sus llamadas. | `apiClient.ts:70-71`, `apiClient.ts:92`, `apiClient.ts:115` |
| CORS | Lista explícita de orígenes (`CORS_ORIGIN`, separada por comas), `credentials: true`; permite la cabecera `X-Requested-With`. | `app.setup.ts:66-77`, `env.ts:37` |
| Tamaño del cuerpo | JSON de hasta 32 kb; más grande responde 413 `PAYLOAD_TOO_LARGE`. | `app.setup.ts:18`, `app.setup.ts:81-100` |
| Validación | Los cuerpos y queries se validan con Zod; el fallo responde 422 `VALIDATION_ERROR` con `details` en formato `campo: mensaje`. | `zod-validation.pipe.ts:9-14`, `zod-validation.pipe.ts:33-40` |
| 400 `BAD_REQUEST` | JSON malformado y `{id}` que no es UUID v4 (el mensaje lo genera el framework). | `routes-resolver.js:94-107`, `parse-uuid.pipe.js:33`, `AdminUserController.ts:80` |
| Caché | `Cache-Control: no-store` en `/api/v1/auth`, `/profile`, `/plots` y `/admin`. | `app.setup.ts:102-114` |
| Documentación interactiva | `GET /docs` (Swagger UI) y `GET /docs/openapi.json`; encendidas fuera de producción y apagadas en producción salvo `ENABLE_API_DOCS=true`. | `docs.controller.ts:41-72`, `env.ts:62-65`, `env.ts:189-196` |

Comprobado el 2026-12-03 contra el código real con un arnés local (no versionado): JSON malformado → 400 `BAD_REQUEST`; `{id}` que no es UUID v4 (incluido un UUID v1) → 400; falta de `X-Requested-With` → 403 «La petición no cumple la protección CSRF (falta X-Requested-With)» (`csrf.guard.ts:47-52`); `Origin` fuera de `CORS_ORIGIN` → 403 «El origen de la petición no está permitido» (`csrf.guard.ts:41-43`); cuerpo de 40 kb → 413; ruta inexistente → 404 `NOT_FOUND`; sin `Origin` y con la cabecera → pasa; toda respuesta trae `x-correlation-id`.

Cómo leer el OpenAPI: `security: []` es pública; `[{"sessionCookie":[]}]` exige la cookie `access_token`; `[{"refreshCookie":[]},{}]` (refresh y logout) significa «cookie `refresh_token` o `refreshToken` en el cuerpo». Las respuestas transversales (400, 401, 413, 422, 429, 500, 503) viven en `components.responses` y se referencian con `$ref`; el 403 se describe por operación porque sus causas cambian.

## 3. Endpoints del primer flujo

La evidencia de cada fila está en la sección 4 (por operación) y en la sección 2 (reglas transversales).

Errores transversales: toda operación con cuerpo puede responder 400 `BAD_REQUEST` (JSON malformado) y 413 `PAYLOAD_TOO_LARGE`; todas pueden responder 500 `INTERNAL_ERROR` y 503 `SERVICE_UNAVAILABLE`; todo método mutante puede responder 403 `FORBIDDEN` por CSRF. «Sesión» significa cookie `access_token` válida.

| Método y ruta | operationId | Quién puede llamar | Entrada | Éxito | Errores |
| --- | --- | --- | --- | --- | --- |
| `POST /auth/register` | `authRegister` | Cualquiera (público) | `nombre`, `documento`, `correo`, `celular`, `password`, `rol` (4 roles auto-registrables), bloque por rol (`finca`, `empresa` o `transportista`), `aceptaTratamientoDatos: true` | 201 `{ data: { usuario } }`, sin cookies | 400 `BAD_REQUEST` · 403 `FORBIDDEN` · 409 `EMAIL_ALREADY_EXISTS`, `DOCUMENT_ALREADY_EXISTS`, `PHONE_ALREADY_EXISTS`, `NIT_ALREADY_EXISTS`, `CONFLICT` (placa), `USER_ALREADY_EXISTS` · 413 `PAYLOAD_TOO_LARGE` · 422 `VALIDATION_ERROR`, `ROLE_NOT_FOUND` · 429 `RATE_LIMITED` · 500 · 503 |
| `POST /auth/login` | `authLogin` | Cualquiera (público) | `{ correo, password }` | 200 `{ data: { usuario } }` y cookies `access_token` + `refresh_token` | 400 · 401 `INVALID_CREDENTIALS` · 403 `FORBIDDEN` (CSRF), `EMAIL_NOT_VERIFIED` · 413 · 422 `VALIDATION_ERROR` · 429 · 500 · 503 |
| `POST /auth/refresh` | `authRefresh` | Quien tenga un refresh token vigente (cualquier rol) | Cookie `refresh_token` o `{ refreshToken }` en el cuerpo (opcional) | 200 `{ data: { usuario } }` y cookies rotadas | 400 · 401 `TOKEN_INVALID` · 403 `FORBIDDEN` (CSRF), `EMAIL_NOT_VERIFIED` · 413 · 422 (sin token) · 429 · 500 · 503 |
| `POST /auth/logout` | `authLogout` | Quien tenga un refresh token (cualquier rol) | Cookie `refresh_token` o `{ refreshToken }` (opcional) | 204 sin cuerpo y cookies expiradas | 400 · 403 `FORBIDDEN` (CSRF) · 413 · 422 (sin token) · 429 · 500 · 503 |
| `POST /auth/forgot-password` | `authForgotPassword` | Cualquiera (público) | `{ correo }` | 202 `{ data: null }` (respuesta neutra) | 400 · 403 `FORBIDDEN` (CSRF) · 413 · 422 · 429 · 500 · 503 |
| `POST /auth/reset-password` | `authResetPassword` | Cualquiera (público) | `{ token, password }` | 200 `{ data: null }` | 400 · 401 `TOKEN_INVALID` · 403 `FORBIDDEN` (CSRF) · 413 · 422 · 429 · 500 · 503 |
| `POST /auth/verify-email` | `authVerifyEmail` | Cualquiera (público) | `{ token }` | 200 `{ data: null }` | 400 · 401 `TOKEN_INVALID` · 403 `FORBIDDEN` (CSRF) · 413 · 422 · 429 · 500 · 503 |
| `POST /auth/resend-verification` | `authResendVerification` | Cualquiera (público) | `{ correo }` | 202 `{ data: null }` (respuesta neutra) | 400 · 403 `FORBIDDEN` (CSRF) · 413 · 422 · 429 · 500 · 503 |
| `GET /profile/me` | `profileGetMe` | Sesión; los 5 roles | — | 200 `{ data: ProfileSnapshot }` | 401 `TOKEN_INVALID` · 403 `EMAIL_NOT_VERIFIED` · 404 `NOT_FOUND` · 500 · 503 |
| `PATCH /profile/me` | `profileUpdateMe` | Sesión; productor, comprador_b2b y transportista (su propio bloque) | Exactamente un bloque: `productor`, `empresa` o `transportista` | 200 `{ data: ProfileSnapshot }` | 400 · 401 · 403 `FORBIDDEN` (CSRF, rol), `EMAIL_NOT_VERIFIED` · 404 `NOT_FOUND` · 409 `CONFLICT` (placa) · 413 · 422 · 429 · 500 · 503 |
| `GET /admin/users` | `adminUsersList` | Sesión; solo administrador | Query: `search` (2-80), `rol`, `estado`, `limit` (1-100, por defecto 20), `offset` (por defecto 0) | 200 `{ data: { items, total, limit, offset } }` | 401 · 403 `FORBIDDEN` (rol), `EMAIL_NOT_VERIFIED` · 422 · 429 · 500 · 503 |
| `GET /admin/users/{id}` | `adminUsersGet` | Sesión; solo administrador | Ruta: `id` (UUID v4) | 200 `{ data: AdminUser }` | 400 · 401 · 403 · 404 `NOT_FOUND` · 429 · 500 · 503 |
| `PATCH /admin/users/{id}/status` | `adminUsersUpdateStatus` | Sesión; solo administrador | Ruta: `id`; cuerpo `{ estado }` (`ACTIVO`, `INACTIVO`, `SUSPENDIDO`) | 200 `{ data: AdminUser }` | 400 · 401 · 403 · 404 · 409 `CONFLICT` · 413 · 422 · 429 · 500 · 503 |
| `PATCH /admin/users/{id}/role` | `adminUsersUpdateRole` | Sesión; solo administrador | Ruta: `id`; cuerpo `{ rol }` | 200 `{ data: AdminUser }` | 400 · 401 · 403 · 404 · 409 `CONFLICT` · 413 · 422 `VALIDATION_ERROR`, `ROLE_NOT_FOUND` · 429 · 500 · 503 |

Sin código explícito, el estado usa el código transversal: 400 `BAD_REQUEST`, 401 `TOKEN_INVALID`, 403 `FORBIDDEN`, 404 `NOT_FOUND`, 413 `PAYLOAD_TOO_LARGE`, 422 `VALIDATION_ERROR`, 429 `RATE_LIMITED`, 500 `INTERNAL_ERROR`, 503 `SERVICE_UNAVAILABLE`.

## 4. Comportamiento por operación

**`authRegister`**
- Crea el usuario `ACTIVO` y sin verificar; no emite cookies. El estado por defecto es `ACTIVO` (`schema.prisma:55`) y `correo_verificado_en` es nulo (`schema.prisma:57`). La respuesta solo trae `usuario` (`AuthController.ts:84-103`).
- El correo de verificación se envía en segundo plano; un fallo del envío no cambia el 201 (`AuthController.ts:89-96`).
- `rol` solo admite `productor`, `comprador_b2c`, `comprador_b2b` y `transportista` (`authSchemas.ts:27-32`, `authSchemas.ts:170`). Enviar `administrador` responde 422 por el esquema; por eso `ROLE_NOT_ALLOWED` (`RegisterUserUseCase.ts:52-54`) no es alcanzable por HTTP.
- Cada rol exige su bloque: `finca` (productor), `empresa` (comprador_b2b) o `transportista`; si falta, 422 (`RegisterUserUseCase.ts:56-66`, `Role.ts:27-29`).
- `aceptaTratamientoDatos` debe ser `true` (`authSchemas.ts:174-181`).
- Contraseña: ver [política](#política-de-contraseña).
- Los conflictos de unicidad se comprueban en este orden: correo, documento, celular (`RegisterUserUseCase.ts:102-118`). El NIT y la placa se detectan al insertar (`PrismaUserRepository.ts:619-634`). Códigos y mensajes: `AuthErrors.ts:17-45`, `AuthErrors.ts:59-63`.

**`authLogin`**
- Correo inexistente, cuenta `INACTIVO` o `SUSPENDIDO`, y contraseña incorrecta devuelven el mismo 401 `INVALID_CREDENTIALS` (`LoginUseCase.ts:24-33`, `AuthErrors.ts:65-69`).
- Con contraseña correcta y correo sin verificar: 403 `EMAIL_NOT_VERIFIED` (`LoginUseCase.ts:35-38`, `AuthErrors.ts:71-75`).
- Emite las dos cookies y guarda el refresh token con su familia (`AuthController.ts:116`, `LoginUseCase.ts:54-65`).

**`authRefresh`**
- Toma `refreshToken` del cuerpo y, si no viene, de la cookie `refresh_token`; el del cuerpo tiene prioridad (`SessionTokenInterceptor.ts:27-38`). El frontend lo llama sin cuerpo (`authClient.ts:30-34`).
- Rota el token: reutilizar uno ya rotado o revocado revoca toda la familia y responde 401 (`RefreshTokenUseCase.ts:27-32`, `RefreshTokenUseCase.ts:52-60`).
- Cuenta no `ACTIVO`: 401 `TOKEN_INVALID`; sin correo verificado: 403 `EMAIL_NOT_VERIFIED` (`RefreshTokenUseCase.ts:38-45`).
- Sin token por ninguna vía: 422 (`authSchemas.ts:195-199`).

**`authLogout`**
- Revoca el refresh token recibido y expira ambas cookies (`LogoutUseCase.ts:11-20`, `SessionCookieService.ts:55-58`).
- Con un token presente responde 204 aunque sea inválido, esté expirado o ya revocado (`LogoutUseCase.ts:12-16`). Sin token por ninguna vía responde 422 (`authSchemas.ts:201`).

**`authForgotPassword`**
- Siempre 202 con mensaje neutro (`AuthController.ts:164-177`). Solo envía correo a cuentas `ACTIVO`, con un enfriamiento de 5 minutos por cuenta; el enlace dura 30 minutos (`RequestPasswordResetUseCase.ts:9-10`, `RequestPasswordResetUseCase.ts:25-37`).
- El enlace es `<APP_BASE_URL>/?resetToken=<token>` (`RequestPasswordResetUseCase.ts:54`).

**`authResetPassword`**
- Token inválido, expirado, usado o de una cuenta no `ACTIVO`: 401 `TOKEN_INVALID` (`ResetPasswordUseCase.ts:21-28`).
- La política de contraseña se valida antes de consumir el token (`ResetPasswordUseCase.ts:30-37`). Al terminar revoca todos los refresh tokens del usuario (`ResetPasswordUseCase.ts:39-40`).

**`authVerifyEmail`**
- Token inválido, expirado, usado o de una cuenta no `ACTIVO`: 401 `TOKEN_INVALID` (`VerifyEmailUseCase.ts:18-30`).

**`authResendVerification`**
- Siempre 202 con mensaje neutro (`AuthController.ts:203-216`). Solo envía a cuentas `ACTIVO` y sin verificar, con enfriamiento de 60 segundos por cuenta; el enlace dura 24 horas y cada envío invalida los anteriores (`RequestEmailVerificationUseCase.ts:9-10`, `RequestEmailVerificationUseCase.ts:25-39`).
- El registro cuenta como primer envío: un reenvío en los 60 segundos siguientes no genera otro correo y igual responde 202 (`AuthController.ts:92-96`, `RequestEmailVerificationUseCase.ts:30-37`).
- El enlace es `<APP_BASE_URL>/?verifyToken=<token>` (`RequestEmailVerificationUseCase.ts:54`).

**`profileGetMe`** y **`profileUpdateMe`**
- Todo el controlador exige sesión (`ProfileController.ts:14-15`). `GET` no tiene límite de tasa (`ProfileController.ts:22-27`).
- `PATCH` acepta exactamente un bloque (`profileSchemas.ts:65-79`) y debe corresponder al rol: productor→`productor`, comprador_b2b→`empresa`, transportista→`transportista`; otro bloque, o un rol sin perfil editable (comprador_b2c, administrador), responde 403 (`UpdateProfileUseCase.ts:58-79`).
- Si la cuenta no tiene la fila del perfil que se edita: 404 (`UpdateProfileUseCase.ts:93-95`). `latitud` y `longitud` van juntas (`UpdateProfileUseCase.ts:100-102`). Una placa duplicada responde 409 `CONFLICT` (`PrismaUserRepository.ts:414-419`).

**Administración de usuarios**
- El controlador exige sesión, rol `administrador` y límite de tasa (`AdminUserController.ts:41-43`). Los casos de uso repiten la comprobación del rol (`ListAdminUsersUseCase.ts:36-38`, `UpdateUserStatusUseCase.ts:21-23`).
- `adminUsersUpdateStatus`: nadie cambia su propio estado (409) ni deja al sistema sin administradores `ACTIVO` (409) (`UpdateUserStatusUseCase.ts:34-40`, `UpdateUserStatusUseCase.ts:61-67`). Pasar a un estado distinto de `ACTIVO` revoca los refresh tokens; repetir el estado actual no cambia nada (`PrismaUserRepository.ts:519-535`).
- `adminUsersUpdateRole`: nadie cambia su propio rol (409); un `rol` fuera del catálogo responde 422 `ROLE_NOT_FOUND`; asignar productor, comprador_b2b o transportista exige el perfil correspondiente (409); no se quita `administrador` al último administrador `ACTIVO` (409) (`UpdateUserRoleUseCase.ts:32-47`, `UpdateUserRoleUseCase.ts:54-73`, `UpdateUserRoleUseCase.ts:95-101`). Un cambio efectivo revoca los refresh tokens (`PrismaUserRepository.ts:581-584`).
- Ambos cambios escriben un evento en `audit_events` (`UpdateUserStatusUseCase.ts:42-55`, `PrismaUserRepository.ts:537`, `PrismaUserRepository.ts:586`, `PrismaUserRepository.ts:592-600`).
- `AdminUser` incluye `documento` y `celular`, y nunca el hash de contraseña (`adminUserSchemas.ts:10-13`, `adminUserSchemas.ts:22-32`).

### Política de contraseña

Entre 8 y 72 caracteres, con al menos una letra (A-Z, a-z, vocales con tilde, ü o ñ) y al menos un dígito (`Password.ts:3-25`). El esquema del contrato solo comprueba la longitud (`authSchemas.ts:166-169`, `authSchemas.ts:216-219`); la regla de letra y dígito la aplica el caso de uso y responde 422 `VALIDATION_ERROR` con el mensaje «La contraseña debe incluir letras y números» (`Password.ts:20-22`). El login no aplica la política (`authSchemas.ts:190-192`). El OpenAPI la describe en el campo `password` de `RegisterRequestBody` y `ResetPasswordRequestBody`.

## 5. Matriz de roles × operación

«Anónimo» es una petición sin sesión. Para `authRefresh` y `authLogout`, anónimo sin refresh token recibe 422 (`SessionTokenInterceptor.ts:33-38`, `authSchemas.ts:195-201`).

| Operación | Anónimo | productor | comprador_b2c | comprador_b2b | transportista | administrador |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| `authRegister` | Sí | Sí | Sí | Sí | Sí | Sí |
| `authLogin` | Sí | Sí | Sí | Sí | Sí | Sí |
| `authRefresh` | No | Sí | Sí | Sí | Sí | Sí |
| `authLogout` | No | Sí | Sí | Sí | Sí | Sí |
| `authForgotPassword` | Sí | Sí | Sí | Sí | Sí | Sí |
| `authResetPassword` | Sí | Sí | Sí | Sí | Sí | Sí |
| `authVerifyEmail` | Sí | Sí | Sí | Sí | Sí | Sí |
| `authResendVerification` | Sí | Sí | Sí | Sí | Sí | Sí |
| `profileGetMe` | No | Sí | Sí | Sí | Sí | Sí |
| `profileUpdateMe` | No | Sí | No | Sí | Sí | No |
| `adminUsersList` | No | No | No | No | No | Sí |
| `adminUsersGet` | No | No | No | No | No | Sí |
| `adminUsersUpdateStatus` | No | No | No | No | No | Sí |
| `adminUsersUpdateRole` | No | No | No | No | No | Sí |

Reglas que lo hacen cumplir:
- Las rutas de `/auth` no llevan guard de sesión (`AuthController.ts:66-80`).
- `profileGetMe` y `profileUpdateMe` exigen sesión sin filtrar por rol; el rol lo decide el caso de uso (`ProfileController.ts:14-15`, `UpdateProfileUseCase.ts:58-79`). Los roles autorizados de `profileUpdateMe` (productor, comprador_b2b, transportista) salen de ese caso de uso.
- `/admin/users` usa `@Roles('administrador')`; otro rol recibe 403 `FORBIDDEN` («Tu rol no tiene permisos para realizar esta operación»); sin sesión, 401 (`AdminUserController.ts:41-43`, `roles.guard.ts:20-49`).
- La sesión se revalida en cada petición contra la base: usuario existente, `ACTIVO`, rol igual al del token y correo verificado (`SessionAuthGuard.ts:39-46`).

## 6. Duración de sesión

| Elemento | Valor por defecto | Variable | Render | Evidencia |
| --- | --- | --- | --- | --- |
| Access token (cookie `access_token`) | 15 minutos | `JWT_ACCESS_EXPIRES_IN` | `15m` | `env.ts:31`, `render.yaml:34-35`, `SessionCookieService.ts:43-47` |
| Refresh token (cookie `refresh_token`) | 7 días | `JWT_REFRESH_EXPIRES_IN` | `7d` | `env.ts:32`, `render.yaml:36-37`, `SessionCookieService.ts:16`, `SessionCookieService.ts:48-52`, `JwtTokenService.ts:87-90` |
| Enlace de verificación de correo | 24 horas | constante | — | `RequestEmailVerificationUseCase.ts:9` |
| Enlace de recuperación | 30 minutos | constante | — | `RequestPasswordResetUseCase.ts:9` |

- El formato de duración es `<número><s|m|h|d>`; otro formato falla al emitir tokens (`JwtTokenService.ts:22-31`).
- Cada refresh emite un par nuevo y marca el anterior como rotado (`RefreshTokenUseCase.ts:47-60`). Al vencer el access token, la ruta protegida responde 401 `TOKEN_INVALID` y el cliente debe llamar a `authRefresh` (el frontend lo hace en silencio: `apiClient.ts:66-85`, `apiClient.ts:126`).

## 7. Límites de tasa

**Mecánica.** El límite se cuenta por ruta y por origen de la petición, dentro de una ventana de tiempo. Al superarlo responde 429 `RATE_LIMITED` con el mensaje «Demasiados intentos. Intente de nuevo más tarde.» (`AuthThrottlerGuard.ts:30-37`). La cabecera `Retry-After` indica los segundos restantes y las solicitudes aceptadas llevan `X-RateLimit-Limit`, `X-RateLimit-Remaining` y `X-RateLimit-Reset` (`throttler.guard.js:132-151`). Verificado en una prueba local el 2026-12-03: con límite 5, cinco respuestas 200 con `Remaining` de 4 a 0 y, desde la sexta, 429 con `Retry-After: 900`. Para repetir una prueba de límite en local, reinicia la API.

| Ruta | Límite | Evidencia |
| --- | --- | --- |
| `authRegister`, `authLogin`, `authLogout`, `authForgotPassword`, `authResetPassword`, `authVerifyEmail`, `authResendVerification` | `RATE_LIMIT_MAX_ATTEMPTS` por ventana de `RATE_LIMIT_WINDOW_MS` | `AuthController.ts:49-52`, `AuthController.ts:83` |
| `authRefresh` | `RATE_LIMIT_MAX_ATTEMPTS` × 10 | `AuthController.ts:130-131` |
| `profileUpdateMe` | `RATE_LIMIT_MAX_ATTEMPTS` × 3 | `ProfileController.ts:29-33` |
| `profileGetMe` | Sin límite propio | `ProfileController.ts:22-27` |
| `adminUsersList`, `adminUsersGet` | 60 por minuto | `AdminUserController.ts:54`, `AdminUserController.ts:77` |
| `adminUsersUpdateStatus`, `adminUsersUpdateRole` | 30 por minuto | `AdminUserController.ts:92`, `AdminUserController.ts:110` |

Valores de las variables: por defecto `RATE_LIMIT_WINDOW_MS=900000` (15 minutos) y `RATE_LIMIT_MAX_ATTEMPTS=5` (`env.ts:35-36`); las pruebas automáticas usan los mismos valores (`tests/env.setup.ts:11-14`). Con 5, el refresh admite 50 y `PATCH /profile/me` 15 por ventana. Los límites por minuto de las demás rutas están en el [Apéndice A](#apéndice-a-operaciones-fuera-del-primer-flujo).

**Enfriamientos por cuenta.** Los únicos límites por cuenta son los enfriamientos del correo de recuperación (5 minutos, `RequestPasswordResetUseCase.ts:10`) y del de verificación (60 segundos, `RequestEmailVerificationUseCase.ts:10`).

## 8. Estados de usuario

Estados: `ACTIVO`, `INACTIVO`, `SUSPENDIDO` (`User.ts:5`; enum en `schema.prisma:11-15`). El código solo distingue «`ACTIVO`» de «no `ACTIVO`» (`User.ts:89-91`), así que `INACTIVO` y `SUSPENDIDO` se tratan igual. Un alta nueva queda `ACTIVO` y sin verificar. Por la API, el estado solo cambia con `adminUsersUpdateStatus` (`UpdateUserStatusUseCase.ts:42`).

| Operación | `ACTIVO` y verificado | `ACTIVO` sin verificar | `INACTIVO` o `SUSPENDIDO` |
| --- | --- | --- | --- |
| `authLogin` | 200 con cookies | Contraseña correcta: 403 `EMAIL_NOT_VERIFIED`. Incorrecta: 401 | 401 `INVALID_CREDENTIALS` (igual que contraseña incorrecta) |
| `authRefresh` | 200 | 403 `EMAIL_NOT_VERIFIED` | 401 `TOKEN_INVALID` |
| Rutas con sesión | Pasa | 403 `EMAIL_NOT_VERIFIED` | 401 `TOKEN_INVALID` |
| `authForgotPassword` | 202 y correo | 202 y correo (no exige verificación) | 202 sin correo |
| `authResetPassword` | 200 | 200 (la cuenta sigue sin verificar) | 401 `TOKEN_INVALID` |
| `authVerifyEmail` | 401 (el token ya se usó) | 200 | 401 `TOKEN_INVALID` |
| `authResendVerification` | 202 sin correo | 202 y correo (enfriamiento de 60 s) | 202 sin correo |

Evidencia: login `LoginUseCase.ts:26-38`; refresh `RefreshTokenUseCase.ts:38-45`; guard `SessionAuthGuard.ts:39-46`; recuperación `RequestPasswordResetUseCase.ts:25-27`, `ResetPasswordUseCase.ts:25-28`; verificación `VerifyEmailUseCase.ts:22-25`; reenvío `RequestEmailVerificationUseCase.ts:25-27`. Cuando un administrador pasa una cuenta a un estado distinto de `ACTIVO`, sus refresh tokens se revocan y el access token deja de servir en la siguiente petición (`PrismaUserRepository.ts:530-535`, `SessionAuthGuard.ts:39-42`).

## 9. Base de datos caída (503)

- Un error de conexión de Prisma (códigos P1001, P1002, P1008, P1017, P2021, P2022, o un mensaje con `can't reach database server`, `connection terminated`, `econnrefused`, `enotfound` o `etimedout`) se traduce a 503 `SERVICE_UNAVAILABLE` con el mensaje «El servicio de datos no está disponible. Intente de nuevo más tarde.» (`prismaErrors.ts:25-40`, `all-exceptions.filter.ts:83-95`). El cuerpo no incluye detalles internos.
- Aplica a toda operación que llega a consultar la base, y las 26 pueden hacerlo: el login (`LoginUseCase.ts:24`), toda ruta con sesión (`SessionAuthGuard.ts:39`) y los listados públicos (`PlotController.ts:102`, `ProductController.ts:65`). Lo que se rechaza antes de tocar la base no cambia: CSRF 403 (`csrf.guard.ts:41-53`), validación 422 (`zod-validation.pipe.ts:36-38`), cookie ausente o con firma inválida 401 (`SessionAuthGuard.ts:28-37`) y logout con un token no verificable, que responde 204 (`LogoutUseCase.ts:12-16`).
- Un error de base de datos no reconocido responde 500 `INTERNAL_ERROR` (`all-exceptions.filter.ts:97-106`). Caso particular: si la conexión falla **durante** la transacción de alta de `authRegister`, el repositorio lo envuelve y responde 500 en lugar de 503 (`PrismaUserRepository.ts:173-175`, `PrismaUserRepository.ts:619-622`); las consultas previas del alta sí devuelven 503 (`RegisterUserUseCase.ts:47`, `RegisterUserUseCase.ts:102-106`).
- Sondas: `GET /health` responde 200 sin tocar la base; `GET /health/ready` ejecuta `SELECT 1` y responde 503 con `{ "status": "error", "database": "down" }` si falla (`health.controller.ts:21-28`, `health.controller.ts:30-48`). Render usa `/health` como health check, así que el servicio puede figurar sano con la base caída (`render.yaml:20`).
- Historial: las auditorías del 2026-11-02 y 2026-11-03 observaron login con 500 y `/health/ready` con 503 (`docs/despliegue.md:3-7`). La traducción a 503 del login llegó después (commit `9e5ce4b`, 2026-11-04).

## 10. Correo de verificación en desarrollo y pruebas

- Con `SMTP_HOST` definido se envía por SMTP; sin él, cada correo se escribe como archivo de texto en `MAIL_DIR` (`identity.module.ts:98-114`). `MAIL_DIR` vale `/tmp/agroconnect-mails` por defecto (`env.ts:41`) y `/tmp/agroconnect-mails-test` en las pruebas automáticas (`tests/env.setup.ts:23`). En producción `SMTP_HOST` es obligatorio, así que no se escriben archivos (`env.ts:88-95`).
- Nombre del archivo: `<epoch-ms>-email-verification.txt` o `<epoch-ms>-password-reset.txt`. El directorio se crea con permisos `0700` y los archivos con `0600`: solo los lee el usuario del sistema que ejecuta la API (`FileEmailService.ts:34`, `FileEmailService.ts:54`, `FileEmailService.ts:57-63`).
- El enlace lleva un token de 64 caracteres hexadecimales: `<APP_BASE_URL>/?verifyToken=<token>` o `/?resetToken=<token>` (`RequestEmailVerificationUseCase.ts:41`, `RequestEmailVerificationUseCase.ts:54`, `RequestPasswordResetUseCase.ts:41`, `RequestPasswordResetUseCase.ts:54`). `APP_BASE_URL` vale `http://localhost:5173` por defecto (`env.ts:40`).
- El correo de verificación se escribe unos instantes después del 201 del registro, porque se envía en segundo plano (`AuthController.ts:89-96`).

```bash
# Archivos más recientes (cambia la ruta si definiste MAIL_DIR)
ls -t "${MAIL_DIR:-/tmp/agroconnect-mails}" | head -5

# Token de verificación del último correo
grep -ho 'verifyToken=[a-f0-9]*' \
  "$(ls -t "${MAIL_DIR:-/tmp/agroconnect-mails}"/*-email-verification.txt | head -1)"
```

Con el valor obtenido: `POST /api/v1/auth/verify-email` con `{ "token": "<valor>" }`. Para recuperación de contraseña, el mismo procedimiento con `*-password-reset.txt` y `resetToken`.

## 11. Cuentas de prueba

> **Solo contra una base de pruebas** (la local de `docker-compose.yml` o `agroconnect_test`). Revisa `DATABASE_URL` y `DATABASE_SCHEMA` antes de ejecutar cualquier script. Nunca los apuntes a la base de producción. Las contraseñas se pasan por variable de entorno; no las escribas en archivos del repositorio.

La base local define `agroconnect_dev` (`docker-compose.yml:19`); `agroconnect_test` se crea a mano (`docs/guia-arranque-postgis.md:45`).

| Script (`apps/api/package.json`) | Qué hace | Guardas y cuidados | Evidencia |
| --- | --- | --- | --- |
| `npm run prisma:seed -w @agroconnect/api` | Siembra los 5 roles, dos cuentas verificadas y `ACTIVO` (un administrador y un productor; los correos están en `prisma/seed.ts`) y tres parcelas | Exige `SEED_ADMIN_PASSWORD` y `SEED_PRODUCER_PASSWORD` (con la política de contraseña). Solo corre con `NODE_ENV` `development` o `test` y base en `localhost`, `127.0.0.1` o `::1`; otro destino exige `ALLOW_DEV_SEED=true`; en producción se niega siempre. Re-ejecutarlo no cambia contraseñas existentes (`prisma/seed.ts:302-306`). La cuenta productor **no** tiene fila en `producer_profiles`: el seed solo inserta en `roles`, `users` y `plots` (`prisma/seed.ts:257`, `prisma/seed.ts:297`, `prisma/seed.ts:387`), así que `PATCH /profile/me` le responde 404 (`UpdateProfileUseCase.ts:93-95`) | `apps/api/package.json:28`, `prisma/seed.ts:108-127`, `prisma/seed.ts:181-192`, `prisma/seed.ts:224-250`, `prisma/seed.ts:297-301` |
| `npm run create:admin -w @agroconnect/api` | Crea un administrador verificado y `ACTIVO` | Variables: `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_DOCUMENT`, `ADMIN_PHONE` (y `ADMIN_NAME`). Aborta si el correo, documento o celular ya existen. Actúa sobre la base de `DATABASE_URL`: revísala antes de ejecutarlo. Carga la validación de entorno de la API, así que necesita también las variables obligatorias (`JWT_*`) | `apps/api/package.json:32`, `scripts/create-admin.ts:4-12`, `scripts/create-admin.ts:15`, `scripts/create-admin.ts:26-30`, `scripts/create-admin.ts:42-49`, `scripts/create-admin.ts:51-63` |
| `npm run seed:e2e-admin -w @agroconnect/api` | Crea o actualiza el administrador de la suite E2E | Solo para la base `_test` de la suite E2E (`frontend/e2e/global-setup.ts:11-19`). No lo ejecutes contra otra base | `apps/api/package.json:31`, `scripts/seed-e2e-admin.ts:1-8`, `scripts/seed-e2e-admin.ts:37-59`, `frontend/e2e/global-setup.ts:11-19`, `frontend/e2e/global-setup.ts:43` |
| `npm run seed:products -w @agroconnect/api` | Carga 10 productos aprobados; no crea cuentas | Se niega con `NODE_ENV=production` | `apps/api/package.json:30`, `scripts/seed-products.ts:248-250` |
| `npm run test:reset-db -w @agroconnect/api` | Vacía las tablas de la base de pruebas y vuelve a sembrar los 5 roles | **Destructivo**. Sin `--yes` solo simula. Solo actúa si el nombre de la base termina en `_test` y nunca con `NODE_ENV=production` | `apps/api/package.json:29`, `scripts/reset-test-db.ts:5-17`, `scripts/reset-test-db.ts:115-128` |

Los otros cuatro roles no tienen script: se crean por la API.
1. `POST /api/v1/auth/register` con el `rol` y su bloque (productor→`finca`, comprador_b2b→`empresa`, transportista→`transportista`; comprador_b2c no lleva bloque).
2. Leer el token del correo en `MAIL_DIR` (sección 10).
3. `POST /api/v1/auth/verify-email` y después `POST /api/v1/auth/login`.

```bash
# Ejemplo mínimo (comprador_b2c). Usa una contraseña de prueba que cumpla la política.
curl -i -c jar.txt http://localhost:4000/api/v1/auth/register \
  -H 'Content-Type: application/json' \
  -H 'Origin: http://localhost:5173' -H 'X-Requested-With: XMLHttpRequest' \
  -d '{"nombre":"Prueba Comprador","documento":"1012345678","correo":"qa.b2c@example.test","celular":"3001234567","password":"<contraseña-de-prueba>","rol":"comprador_b2c","aceptaTratamientoDatos":true}'
```

`apps/api/scripts/evidence-session.mjs` no está en `package.json` y hoy no sirve para pruebas: registra y hace login sin verificar el correo ni enviar `X-Requested-With` (`evidence-session.mjs:7-10`, `evidence-session.mjs:32-40`), así que recibe 403 (`LoginUseCase.ts:35-38`, `csrf.guard.ts:47-52`).

## 12. Entornos

| Entorno | Qué es | Evidencia |
| --- | --- | --- |
| Local | `docker-compose.yml` levanta solo la base: PostgreSQL 16 con PostGIS 3.4, contenedor `agroconnect-postgres`, en `127.0.0.1:5434`, base `agroconnect_dev`. La API corre en el host (`npm run dev -w @agroconnect/api`, puerto 4000) y el frontend con Vite (5173). | `docker-compose.yml:11-29`, `apps/api/package.json:11`, `docs/despliegue.md:78-94` |
| Staging (Docker) | `docker-compose.staging.yml` define la capa de datos: PostgreSQL con TLS en `127.0.0.1:5435`, MongoDB con TLS, Adminer y respaldos diarios. **No incluye la API ni el frontend.** | `docker-compose.staging.yml:2-11`, `docker-compose.staging.yml:16`, `docker-compose.staging.yml:46`, `docker-compose.staging.yml:53`, `docker-compose.staging.yml:84`, `docker-compose.staging.yml:96`, `docker-compose.staging.yml:118` |
| Producción (Render y Vercel) | La API se despliega como servicio web en Render (`render.yaml`) y el frontend en Vercel. La base de datos, el correo y Cloudinary se configuran en los paneles de cada plataforma. | `render.yaml:8-29`, `docs/despliegue.md:11-15` |

**Estado de producción.** Cambia con el tiempo y no se registra en este documento. Antes de probar contra producción, ejecuta `npm run diagnose:prod` (`package.json:23`, `scripts/diagnose-production.mjs:1-14`); es de solo lectura y no crea usuarios. Sin la base de datos, el login y las rutas con sesión responden 503 (sección 9).

## 13. Trazabilidad propuesta

> **Propuesta, pendiente de validación del Product Owner.** No modifica la matriz oficial. Totales de la fuente: 17 módulos, 68 RF, 66 CU y 69 HU, verificados el 2026-12-03 con `matriz_trazabilidad_rf_cu_hu_detalle.csv` (68 filas, 17 módulos), `notion_cu_pages.json` (66 páginas) y `notion_hu_pages.json` (69 páginas).

| Capacidad (operaciones) | RF propuesto | Módulo | CU propuesto | HU propuesta |
| --- | --- | --- | --- | --- |
| Registro (`authRegister`) | RF-05 Registro multi-rol de usuarios | M02 | CU#01 Registrar Productor; para transportista, CU#29 Registrar Transportista. La lista de CU no tiene un registro de comprador B2C ni B2B (`docs/notion_cu_pages.json:4-329`) | HU01 Registro de usuario; para transportista, HU25 Registro de transportistas |
| Verificación de correo (`authVerifyEmail`, `authResendVerification`) | Sin RF propio; relacionada con RF-01 Autenticación de usuarios | M01 | Sin CU propio | Sin HU propia |
| Inicio de sesión (`authLogin`) | RF-01 Autenticación de usuarios | M01 | CU#02 Iniciar Sesión | HU02 Inicio de sesión |
| Renovar y cerrar sesión (`authRefresh`, `authLogout`) | RF-03 Control de sesiones | M01 | No existe CU de cerrar sesión; CU#02 como base | HU13 Control de sesiones |
| Recuperar contraseña (`authForgotPassword`, `authResetPassword`) | RF-02 Recuperación de contraseña | M01 | CU#22 Recuperar Contraseña | HU12 Recuperación de contraseña |
| Perfil (`profileGetMe`, `profileUpdateMe`) | RF-06 Edición de perfil | M02 | CU#23 Editar Perfil de Usuario | HU03 Gestión de perfil |
| Consultar usuarios (`adminUsersList`, `adminUsersGet`) | RF-08 Búsqueda y consulta de usuarios | M02 | CU#15 Gestionar Usuarios (Admin) | HU15 Búsqueda de usuarios |
| Cambiar estado (`adminUsersUpdateStatus`) | RF-09 Desactivación de usuarios | M02 | CU#15 Gestionar Usuarios (Admin) | HU16 Desactivación de usuarios |
| Cambiar rol (`adminUsersUpdateRole`) | RF-07 Gestión de roles y permisos | M02 | CU#15 Gestionar Usuarios (Admin) | HU09 Gestión de roles |
| Autorización por rol y auditoría de cambios (transversal) | RF-34 Control de accesos RBAC; RF-35 Registro de actividad | M10 | CU#17 Gestionar Accesos; CU#18 Registrar Actividad del Sistema | HU34 Control de accesos; HU35 Registro de actividad |

Evidencia de títulos y módulos:
- RF y su CU/HU en la matriz: `docs/matriz_trazabilidad_rf_cu_hu_detalle.csv:2-10`, `:24` (RF-23 Registro de transportistas → CU#29, HU25) y `:35-36`.
- Títulos de CU: `docs/notion_cu_pages.json:4` (CU#01), `:9` (CU#02), `:74` (CU#15), `:109` (CU#22), `:114` (CU#23), `:144` (CU#29), `:84` (CU#17), `:89` (CU#18).
- Títulos de HU: `docs/notion_hu_pages.json:4` (HU01), `:9` (HU02), `:14` (HU03), `:44` (HU09), `:59` (HU12), `:64` (HU13), `:74` (HU15), `:79` (HU16), `:124` (HU25), `:169` (HU34), `:174` (HU35).
- Módulos: M01 «Gestión de Inicio y Panel General» y M02 «Gestión de Usuarios y Perfiles» (`docs/matriz_trazabilidad_resumen.md:22-23`), M10 «Seguridad y Control» (`docs/matriz_trazabilidad_resumen.md:31`). El resumen por módulo ya lista CU#02, CU#22, HU02, HU12 y HU13 dentro de M01 (`docs/matriz_trazabilidad_resumen.md:44-48`).
- RF de la administración de usuarios en el código: RF-07, RF-08 y RF-09 (`adminUserSchemas.ts:2`).

**Discrepancia en la matriz (sin corregir).** La matriz del repositorio mapea RF-01 (Autenticación de usuarios), RF-02 (Recuperación de contraseña) y RF-03 (Control de sesiones) a CU#09 y CU#36, y los tres a HU14 (`docs/matriz_trazabilidad_rf_cu_hu_detalle.csv:2-4`). CU#09 es «Visualizar Dashboard del Productor» y CU#36 es «Configurar Preferencias Iniciales del Sistema»; HU14 es «Panel general» (`docs/notion_cu_pages.json:44`, `docs/notion_cu_pages.json:179`, `docs/notion_hu_pages.json:69`). Por título, los CU naturales serían CU#02 «Iniciar Sesión» y CU#22 «Recuperar Contraseña» (`docs/notion_cu_pages.json:9`, `docs/notion_cu_pages.json:109`), con HU02, HU12 y HU13. No existe un CU de cerrar sesión: en `docs/notion_cu_pages.json` solo CU#02 menciona la sesión (`:9`). Otros desajustes de la misma matriz: RF-08 apunta a HU09 en vez de HU15, y RF-09 a CU#23 y HU03 en vez de CU#15 y HU16 (`docs/matriz_trazabilidad_rf_cu_hu_detalle.csv:9-10`).

## 14. Discrepancias y pendientes

Diferencias entre runtime y contrato que no se resolvieron porque exigirían cambiar `apps/api/src` o las reglas de validación (fuera del alcance de SCRUM-25):

1. **Campos desconocidos.** Los cuerpos declaran `additionalProperties: false` (salida por defecto de `z.toJSONSchema`), pero Zod descarta los campos desconocidos sin error y la API responde 2xx (`zod-validation.pipe.ts:34-40`). Comprobado el 2026-12-03 con `z.object({ a }).safeParse({ a, extra })`: éxito sin `extra`.
2. **Campos con valor por defecto.** `transportista.cadenaFrio` figura como obligatorio en `RegisterRequestBody`, pero el esquema tiene `.default(false)` y el servidor acepta omitirlo (`authSchemas.ts:135`). Los cuerpos se generan en modo salida (`io: output`). Pasarlos a modo entrada volvería opcionales campos como `images` y `coordinates` de la publicación de productos (`.default([])`, `productSchemas.ts:169-176`) y rompería la verificación de tipos del frontend (`openapi.contract.ts:39-41`).
3. **Cuerpo de refresh y logout.** El esquema Zod exige `refreshToken`; el servidor copia antes la cookie al cuerpo (`SessionTokenInterceptor.ts:33-38`). El OpenAPI lo modela con cuerpo opcional y `refreshToken` opcional; es una adaptación hecha en `packages/contracts/src/openapi/paths/auth.ts` (operaciones `authRefresh` y `authLogout`), no en Zod.
4. **`ROLE_NOT_ALLOWED`** existe en el caso de uso, pero el esquema bloquea antes el rol `administrador` con 422 (`RegisterUserUseCase.ts:52-54`, `authSchemas.ts:170`).
5. **503 en el alta.** Una caída de la base durante la transacción de `authRegister` responde 500 y no 503 (`PrismaUserRepository.ts:173-175`, `PrismaUserRepository.ts:619-622`).
6. **`correlationId`.** El filtro lo declara opcional (`all-exceptions.filter.ts:26`); en ejecución siempre existe porque el middleware se registra primero (`app.setup.ts:51`). El OpenAPI lo deja opcional.
7. **Versión.** `info.version` es una constante (`1.1.2`) que debe igualar `apps/api/package.json:3`; no hay verificación automática. Propuesta: que `check:drift` la compare (el script está fuera del alcance de esta tarea).
8. **Documentos y scripts desactualizados.** `scripts/diagnose-production.mjs:105-107` espera 500 con la base caída y el código devuelve 503; `evidence-session.mjs` (sección 11); el estado de producción de `docs/despliegue.md:3-7` y `docs/matriz-ambientes-datos.md:53` es de noviembre y puede no coincidir con el actual.
9. **Componentes sin uso.** `NearbyPlotsQuery`, `ListMyPlotsQuery`, `ProductsQuery` y `AdminUsersQuery` existen en el OpenAPI pero ningún `$ref` los usa (las queries se declaran como parámetros). Ya estaban así y no se retiraron para no romper consumidores de `openapi.d.ts`.
10. **Pendiente de proceso.** El criterio de terminado de SCRUM-25 pide revisión de otro integrante y evidencia en Notion/GitHub.

## Apéndice A. Operaciones fuera del primer flujo

Todas llevan `operationId`, `security`, `x-roles` y errores en el OpenAPI. Las de escritura exigen CSRF (sección 2). Los límites por minuto son por IP y ruta.

| Método y ruta | operationId | Roles (`x-roles`) | Éxito | Límite | Evidencia |
| --- | --- | --- | --- | --- | --- |
| `GET /plots` | `plotsList` | productor, administrador | 200 | 60/min | `PlotController.ts:111-130` |
| `POST /plots` | `plotsCreate` | productor, administrador | 201 | 10/min | `PlotController.ts:133-155` |
| `GET /plots/{id}` | `plotsGet` | Cualquier rol con sesión; solo el propietario (si no, 403) | 200 | 60/min | `PlotController.ts:158-169`, `GetPlotUseCase.ts:30-36` |
| `PATCH /plots/{id}` | `plotsUpdate` | productor, administrador (propietario) | 200 | 20/min | `PlotController.ts:172-195` |
| `DELETE /plots/{id}` | `plotsDelete` | productor, administrador (propietario) | 204 | 20/min | `PlotController.ts:198-209` |
| `GET /plots/nearby` | `plotsListNearby` | Público | 200 | 60/min | `PlotController.ts:95-108` |
| `GET /products` | `productsList` | Público | 200 | 60/min | `ProductController.ts:58-77` |
| `POST /products` | `productsPublish` | productor, administrador | 201 | 10/min | `ProductController.ts:104-121`, `PublishProductUseCase.ts:49-55` |
| `GET /products/pending` | `productsListPending` | administrador | 200 | 30/min | `ProductController.ts:79-102`, `ListPendingProductsUseCase.ts:29-35` |
| `PATCH /products/{id}/moderation` | `productsModerate` | administrador | 200 | 30/min | `ProductController.ts:123-143`, `ModerateProductUseCase.ts:18-20` |
| `PATCH /products/{id}` | `productsUpdateImages` | productor (solo sus productos), administrador | 200 | 20/min | `ProductController.ts:145-162`, `UpdateProductImagesUseCase.ts:23-42` |
| `POST /uploads/signature` | `uploadsCreateSignature` | productor, administrador | 200 | 20/min | `UploadController.ts:14-26`, `GenerateUploadSignatureUseCase.ts:40-55` |

Notas: `POST /uploads/signature` responde 503 si Cloudinary no está configurado (`GenerateUploadSignatureUseCase.ts:48-55`). El catálogo público solo lista productos con moderación `approved` (`PrismaProductRepository.ts:22`). Una edición de imágenes hecha por un productor devuelve el producto a `pending` (`UpdateProductImagesUseCase.ts:52-56`). El detalle de errores de cada operación está en el OpenAPI.

## Apéndice B. Índice de archivos citados

| Nombre corto | Ruta |
| --- | --- |
| `AuthController.ts`, `ProfileController.ts`, `AdminUserController.ts` | `apps/api/src/modules/identity/presentation/controllers/` |
| `SessionAuthGuard.ts`, `AuthThrottlerGuard.ts`, `roles.guard.ts` | `apps/api/src/modules/identity/presentation/guards/` |
| `SessionCookieService.ts`, `SessionTokenInterceptor.ts`, `session.ts` | `apps/api/src/modules/identity/presentation/http/` |
| `identity.module.ts` | `apps/api/src/modules/identity/presentation/identity.module.ts` |
| `LoginUseCase.ts`, `RefreshTokenUseCase.ts`, `LogoutUseCase.ts`, `RegisterUserUseCase.ts`, `RequestPasswordResetUseCase.ts`, `ResetPasswordUseCase.ts`, `RequestEmailVerificationUseCase.ts`, `VerifyEmailUseCase.ts`, `UpdateProfileUseCase.ts`, `ListAdminUsersUseCase.ts`, `UpdateUserStatusUseCase.ts`, `UpdateUserRoleUseCase.ts` | `apps/api/src/modules/identity/application/use-cases/` |
| `AuthErrors.ts` | `apps/api/src/modules/identity/domain/errors/AuthErrors.ts` |
| `Password.ts` | `apps/api/src/modules/identity/domain/value-objects/Password.ts` |
| `User.ts`, `Role.ts` | `apps/api/src/modules/identity/domain/entities/` |
| `JwtTokenService.ts`, `FileEmailService.ts` | `apps/api/src/modules/identity/infrastructure/services/` |
| `PrismaUserRepository.ts` | `apps/api/src/modules/identity/infrastructure/repositories/PrismaUserRepository.ts` |
| `csrf.guard.ts`, `zod-validation.pipe.ts`, `correlation-id.middleware.ts`, `responses.ts` | `apps/api/src/shared/http/` |
| `all-exceptions.filter.ts`, `errors.ts` | `apps/api/src/shared/errors/` |
| `prismaErrors.ts` | `apps/api/src/shared/infrastructure/prismaErrors.ts` |
| `env.ts` | `apps/api/src/shared/config/env.ts` |
| `app.setup.ts`, `app.module.ts`, `main.ts` | `apps/api/src/` |
| `health.controller.ts` | `apps/api/src/health/health.controller.ts` |
| `docs.controller.ts` | `apps/api/src/docs/docs.controller.ts` |
| `schema.prisma` | `apps/api/prisma/schema.prisma` |
| `prisma/seed.ts` | `apps/api/prisma/seed.ts` |
| `scripts/create-admin.ts`, `scripts/seed-e2e-admin.ts`, `scripts/seed-products.ts`, `scripts/reset-test-db.ts`, `evidence-session.mjs` | `apps/api/scripts/` |
| `tests/env.setup.ts` | `apps/api/tests/env.setup.ts` |
| `authSchemas.ts`, `adminUserSchemas.ts`, `profileSchemas.ts`, `productSchemas.ts`, `openapi.ts` y la carpeta `openapi/` | `packages/contracts/src/` |
| `apiClient.ts`, `authClient.ts` | `frontend/src/services/apiClient.ts`, `frontend/src/auth/api/authClient.ts` |
| `openapi.contract.ts` | `frontend/src/shared/api/openapi.contract.ts` |
| `PlotController.ts`, `GetPlotUseCase.ts` | `apps/api/src/modules/geography/presentation/controllers/`, `apps/api/src/modules/geography/application/use-cases/` |
| `ProductController.ts`, `PublishProductUseCase.ts`, `ListPendingProductsUseCase.ts`, `ModerateProductUseCase.ts`, `UpdateProductImagesUseCase.ts`, `PrismaProductRepository.ts` | `apps/api/src/modules/marketplace/{presentation/controllers,application/use-cases,infrastructure/repositories}/` |
| `UploadController.ts`, `GenerateUploadSignatureUseCase.ts` | `apps/api/src/modules/uploads/{presentation/controllers,application/use-cases}/` |
| `throttler.guard.js`, `throttler.service.js` | `node_modules/@nestjs/throttler/dist/` (versión 6.8.0) |
| `routes-resolver.js` | `node_modules/@nestjs/core/router/routes-resolver.js` (11.2.12) |
| `parse-uuid.pipe.js` | `node_modules/@nestjs/common/pipes/parse-uuid.pipe.js` |
| Archivos de la raíz | `package.json`, `docker-compose.yml`, `docker-compose.staging.yml`, `render.yaml` |
