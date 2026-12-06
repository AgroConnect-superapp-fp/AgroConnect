# SPEC de AgroConnect: contrato técnico del sistema

> **Fuente única del contrato técnico.** Versión **2.0** · 2026-12-05 · Vigente.
>
> Fija el stack, las reglas de calidad y las prohibiciones del proyecto. Un cambio al contrato se propone con un Pull Request sobre este archivo y, si es una decisión de arquitectura, con su ADR en [`docs/adr/`](adr/README.md). Las referencias `SPEC §n` del código y de la documentación apuntan a las secciones numeradas de este documento.

## 1. Identidad del proyecto
- **Nombre oficial**: AgroConnect (una sola palabra, con A y C mayúsculas).
- **Tipo**: plataforma B2B + B2C agropecuaria para Colombia rural.
- **Metodología**: RUP + Scrum (contexto formativo SENA ADSO).
- **Repositorio**: monorepo con npm workspaces y Turborepo (`apps/api`, `frontend`, `packages/contracts` y `packages/config`), desarrollo contract-first ([ADR-015](adr/0015-monorepo-contract-first.md)).

## 2. Stack tecnológico oficial
- **Runtime**: Node.js ≥ 24 (`.nvmrc` y `engines` de la raíz, el API y el frontend).
- **Frontend** (`frontend/`): React 19 + Vite 8 + TypeScript + Tailwind CSS 4, con React Router 7, TanStack Query 5 y PWA (`vite-plugin-pwa`).
- **Backend** (`apps/api/`): NestJS 11 + TypeScript, con Clean Architecture por módulo ([ADR-009](adr/0009-stack-backend-nestjs.md)). Express se retiró como backend el 2026-11-02 (PR #80); NestJS usa `@nestjs/platform-express` solo como adaptador HTTP.
- **TypeScript**: modo estricto en todo el monorepo (`packages/config/tsconfig.base.json`); versión 5.9 en la API y los contratos, 6.0 en el frontend.
- **Contratos** (`packages/contracts/`): Zod 4 es la fuente de los esquemas; el OpenAPI 3.1 se genera desde ellos y el CI verifica que no se desincronicen (`check:drift`).
- **Base de datos**: PostgreSQL 16 + PostGIS 3.4.
- **ORM**: Prisma 7 con el adaptador `@prisma/adapter-pg`.
- **Logs**: Pino (`pino-http`; `pino-pretty` solo en desarrollo).
- **Pruebas**: Jest (API), Vitest (frontend) y Playwright (E2E); ver §6.
- **Assets**: Cloudinary (imágenes optimizadas; el servidor firma la subida, [ADR-021](adr/0021-cloudinary-firmado-imagenes-producto.md)).
- **Mapas**: Leaflet + OpenStreetMap (NUNCA Google Maps).
- **Diseño y documentación (apoyo, fuera del código desplegado)**: Penpot y Stitch para UI/UX; Markdown y Marp para documentos y presentaciones.

## 3. Design System
- **Primary Green**: `#2E7D32` (confianza, agricultura).
- **Accent Yellow**: `#F9A825` (cosecha, energía).
- **Typography**: Inter (UI) + Merriweather (contenido).
- **Touch targets**: mínimo 48×48 px (uso rural con el dedo).
- **Contraste**: WCAG AA como mínimo (4.5:1 en texto normal).

## 4. Fuente única de verdad de la trazabilidad (SENA)
Todo documento nuevo se valida contra estos totales:
- Módulos: 17 | RF: 68 | RNF: 30 | CU: 66 | HU: 69 | Actores: 6

Se comprueban con `node tools/alignment-check/check-alignment.mjs --ci` (el README contra `tools/alignment-check/manifest.json`) y con `python3 scripts/build_traceability_matrix.py --check` (la matriz RF-CU-HU).

## 5. Seguridad y entorno
- **Secretos**: nunca en el código ni en el repositorio. Las variables de entorno van en archivos locales no versionados (`.env`; `.envrc` con direnv es opcional) a partir de las plantillas `apps/api/.env.example`, `frontend/.env.example` y `.env.staging.example`. La API valida su entorno con Zod al arrancar y no inicia si falta o es inválida una variable obligatoria.
- **Validación**: todo input se valida en el servidor con Zod; los esquemas viven en `packages/contracts`. HTTPS en producción.
- **Sesión**: access token (15 min por defecto) y refresh token (7 días por defecto), ambos JWT, en cookies `httpOnly` ([ADR-010](adr/0010-estrategia-de-sesion.md)). El refresh rota por familia y reutilizar un token ya rotado revoca la familia. Sin correo verificado no se inicia sesión.
- **CSRF y CORS**: las peticiones que modifican datos exigen un `Origin` permitido y la cabecera `X-Requested-With`. CORS usa una lista explícita de orígenes (sin comodines; solo `https://` en producción).
- **Contraseñas**: Argon2id. Los hashes bcrypt antiguos se verifican y se migran a Argon2id en el siguiente inicio de sesión válido.
- **Límite de intentos**: rate limiting en login y restablecimiento de contraseña, y en el resto de los endpoints de `/auth` (`AuthThrottlerGuard`).
- **Datos sensibles** (GPS de fincas, datos financieros y datos personales): no se envían a servicios de IA ni a otros servicios en la nube ajenos a la infraestructura de operación del producto; el trabajo asistido con IA sobre estos datos usa solo modelos locales. Nunca se escriben en los logs (§8).

### 5.1 Documentación y tablero
- La documentación formal (plantillas PT-*, requisitos, casos de uso e historias de usuario) vive en Notion; el tablero del equipo vive en Jira (proyecto `SCRUM`).
- Antes de crear un artefacto documental nuevo se consulta Notion para no duplicarlo.

## 6. Estrategia de pruebas
- Todo código nuevo incluye pruebas. TDD recomendado (Red → Green → Refactor) para la lógica de negocio compleja.
- **API: Jest 30 con SWC** (`apps/api/tests/`; `testMatch`: `*.test.ts` y `*.spec.ts`).
  - **Unitarias** (`npm run test:unit -w @agroconnect/api`): `tests/unit/<área>/*.test.ts`, con las áreas `config`, `docs`, `geography`, `identity`, `marketplace`, `prisma`, `shared` y `uploads`. Los dobles de prueba están en `tests/fakes/`.
  - **Integración** (`npm run test:integration -w @agroconnect/api`): `tests/integration/*.e2e.test.ts` (Supertest contra la aplicación NestJS; salvo `health`, usan la base PostgreSQL + PostGIS real de pruebas) y `postgis.testcontainers.test.ts` (Testcontainers).
  - **Base de pruebas aislada**: `TEST_DATABASE_URL` (por defecto la base `agroconnect_test` en `localhost:5434`; ver [`guia-arranque-postgis.md`](guia-arranque-postgis.md)). Nunca la base de desarrollo ni la de producción.
  - **Umbral**: 80 % global en sentencias, ramas, funciones y líneas (`coverageThreshold` en `apps/api/jest.config.js`). Si baja, `npm run test:coverage -w @agroconnect/api` falla.
- **Frontend: Vitest 5**: `frontend/src/**/*.test.ts` y `*.test.tsx`, junto al código que prueban. Cobertura v8 con umbral de 80 % en sentencias, ramas, funciones y líneas, medido solo sobre la lógica crítica que lista `frontend/vitest.config.ts` (servicios, `shared`, hooks, routing, guards, tipos y utilidades). Las pantallas se cubren con E2E.
- **E2E: Playwright** (Chromium) en `frontend/e2e/*.spec.ts`. `npm run test:e2e -w agroconnect-frontend` levanta la API (puerto 4100) y el frontend (puerto 5173) contra una base cuyo nombre termina en `_test`. Flujos cubiertos hoy: registro, verificación de correo y autenticación; acceso de demostración; marketplace (respaldo sin API, imágenes y mapa móvil); publicación de un producto; accesibilidad con axe-core (WCAG AA).
- **Nombres**: `*.test.ts` para las pruebas unitarias del API y del frontend; `*.e2e.test.ts` para las de integración HTTP + base de datos del API; `*.spec.ts` para los E2E de Playwright.
- **Pendiente**: un E2E de la búsqueda geoespacial y otro del flujo de compra (checkout). Este último flujo todavía no existe en el código.
- **Gate del CI**: una cobertura por debajo del umbral o una prueba en rojo bloquea el merge. Los E2E del CI levantan sus propios servicios; no hay ambiente de staging (§11).

## 7. Estrategia de ramas (Git Flow simplificado)
- `main`: producción. Solo recibe Pull Requests desde `develop` o `hotfix/*`; nunca commits directos.
- `develop`: integración. Recibe los PR de las ramas de trabajo (`feature/*`, `fix/*`, `docs/*`, `test/*`, `chore/*`). No existe una rama ni un ambiente `staging`: `develop` no se despliega a staging.
- `feature/<desc>`: nueva funcionalidad. Sale de `develop` y vuelve a `develop`. Las demás ramas de trabajo siguen el mismo ciclo y se borran tras el merge.
- `hotfix/<desc>`: corrección urgente. Sale de `main` y vuelve a `main` y a `develop`.
- Nombres de rama, commits, revisores y ventanas de merge: [`CONTRIBUTING.md`](../CONTRIBUTING.md).

**Protección que aplica GitHub** (rulesets `proteccion-develop` y `proteccion-main`, sin posibilidad de bypass):
- `develop`: Pull Request obligatorio, **1 aprobación**, los 5 checks del CI (API, frontend, E2E, alineación de entornos y contratos), hilos de revisión resueltos y merge por `squash` o `merge`.
- `main`: Pull Request obligatorio, **2 aprobaciones** y los mismos 5 checks.
- En ambas ramas: sin push directo ni borrado, quien hizo el último push no puede aprobar y una aprobación se descarta si llegan commits nuevos.

**Política del equipo** (GitHub no la impone): las dos revisiones en cambios de seguridad, autenticación, base de datos y migraciones o contratos; la matriz de revisores por área; los nombres de rama; las ventanas de merge; el uso de `squash` hacia `develop` (los rulesets aceptan también `merge`); y que los PR a `main` provengan de `develop` o `hotfix/*`.

## 8. Estrategia de logging
- **Logger**: Pino (`apps/api/src/shared/logger/`). JSON estructurado en producción; `pino-pretty` solo cuando `NODE_ENV=development`.
- **Niveles**: `fatal`, `error`, `warn`, `info`, `debug` y `trace`. Se fijan con `LOG_LEVEL` (por defecto `info`).
- **Correlation ID**: cada petición lleva un ID en la cabecera `x-correlation-id`. La API acepta el que envía el cliente si cumple `^[A-Za-z0-9._-]{1,64}$` y, si no, genera un UUID. El ID se escribe en los logs, en la cabecera de la respuesta y en el cuerpo de los errores (`correlationId`).
- **Log HTTP**: `pino-http` registra método y ruta sin la query string (puede contener datos personales), omite `/health` y `/health/ready`, y elige el nivel por el estado de la respuesta (5xx `error`, 4xx `warn`, el resto `info`).
- **Prohibido loggear**: contraseñas, tokens, números de tarjeta y datos personales (PII) de agricultores. Como red de seguridad, el logger redacta por ruta las cabeceras `authorization`, `cookie` y `set-cookie` y los campos de contraseña, token, correo, celular y documento. Esa redacción no reemplaza la regla: estos datos no se pasan al logger.

## 9. Manejo de errores
- **Errores propios** (`apps/api/src/shared/errors/errors.ts`): la clase base abstracta `AppError` y tres derivadas. `DomainError` y `ApplicationError` llevan código, `statusCode` y `details` opcional; `InfrastructureError` es siempre `INTERNAL_ERROR` con estado 500 y conserva la causa.
- **Filtro global**: `AllExceptionsFilter` (registrado como `APP_FILTER`) captura todo lo no manejado (errores propios, `HttpException`, `ZodError` y errores desconocidos), lo registra con Pino y responde siempre con el mismo cuerpo: `{ success: false, error: { code, message, details? }, correlationId }`.
- **Base de datos no disponible**: responde 503 `SERVICE_UNAVAILABLE`, no 500.
- **Nunca tragar errores**: un `catch` sin log ni re-throw es un bug.
- **Seguro para el cliente**: nunca recibe stack traces. En errores 5xx recibe un mensaje genérico con el código `INTERNAL_ERROR` o `SERVICE_UNAVAILABLE`; el detalle va solo al log.

## 10. Presupuesto de rendimiento (rural-first)
- Bundle inicial (gzip): < 200 KB.
- Time to Interactive: < 3,5 s en 3G.
- LCP: < 2,5 s.
- API P95: < 300 ms.
- Lazy loading obligatorio para las rutas no críticas.
- Estado: el CI todavía no mide este presupuesto; ningún job lo vigila.

## 11. CI/CD

Pipeline como código con GitHub Actions (`.github/workflows/`). Gates: 0 errores de lint, cobertura ≥ 80 %, 0 vulnerabilidades críticas y E2E al 100 %.

### Estado actual
El workflow `ci.yml` ("CI — AgroConnect") corre con Node 24 en cada push a `main`, `develop`, `feature/**` y `hotfix/**` y en todo PR hacia `main` o `develop`. Un push que solo cambia `docs/**`, archivos `.md` o `scripts/**` no lo ejecuta; los PR sí.

| Job | Nombre en GitHub | Qué hace |
|---|---|---|
| `api` | API (NestJS) — lint, tipos y pruebas | Compila los contratos, genera el cliente Prisma, ejecuta lint, `typecheck` y `arch:check`, aplica las migraciones a la base de pruebas (PostGIS) y corre `test:coverage` con umbral de 80 %. |
| `frontend` | Frontend — lint, tipos y build | Lint (0 advertencias), `tsc -b`, `test:coverage`, build de producción, verificación de los artefactos PWA, humo del build con Chromium y `npm audit --audit-level=critical`. |
| `e2e` | E2E — registro y autenticación | Necesita `api` y `frontend`. Corre Playwright sobre la API y el frontend levantados en el runner con PostGIS. |
| `alignment` | Alineación de entornos (manifiesto) | `node tools/alignment-check/check-alignment.mjs --ci`. |
| `contracts` | Contratos — sincronía OpenAPI ↔ Zod | `check:drift` y `check:api-types`. |
| `deploy` | Deploy a producción (Vercel) | Necesita `api`, `frontend` y `e2e`. Solo en push a `main`: publica el frontend con `vercel deploy --prod` desde la raíz y falla si falta `VERCEL_TOKEN`. |

- Los cinco primeros son los checks que exigen los rulesets de `develop` y `main` (§7).
- `codeql.yml` ejecuta CodeQL (JavaScript y TypeScript) en push y PR a `main` y `develop` y cada lunes, solo si el repositorio es público. No es un check requerido. `verify-vercel-token.yml` es un diagnóstico manual.
- El CI no ejecuta `nest build`: el build de producción del API corre en el despliegue de Render.
- **Despliegue**: el frontend va a Vercel con el job `deploy`; el API va a Render con el Blueprint `render.yaml`, que no fija la rama que se despliega.
- **Migraciones de producción**: se aplican a mano con `npm run prisma:deploy -w @agroconnect/api` (`prisma migrate deploy`); el CI solo migra la base de pruebas (`docs/despliegue.md`).
- **Verificación de producción**: `npm run diagnose:prod` (solo lectura). El estado de producción cambia; se comprueba con ese comando y no con este documento.

### Objetivo pendiente
Todavía no existe lo siguiente del flujo objetivo (lint → pruebas unitarias → build → pruebas de integración → SAST → staging → E2E → aprobación manual → producción → humo):
- **Ambiente de staging**: `docker-compose.staging.yml` solo levanta la capa de datos (PostgreSQL y MongoDB con TLS, respaldos y Adminer); no hay staging de la API ni del frontend.
- **Pruebas de humo tras el despliegue**: hoy se hacen a mano con `npm run diagnose:prod`.
- **Aprobación manual** antes de producción: el job `deploy` se ejecuta solo al terminar los jobs previos, sin `environment` con revisores.
- **Artefacto inmutable** que pase de staging a producción: hoy Vercel y Render vuelven a compilar el código.

## 12. Prohibiciones absolutas (bajo ninguna circunstancia)
1. Commits directos a `main`.
2. Usar `any` en TypeScript (usar `unknown` con type guards).
3. `console.log` en producción (usar el logger Pino).
4. Secretos en el código fuente.
5. Google Maps (usar Leaflet + OpenStreetMap).
6. Calcular distancias o áreas geoespaciales en JavaScript (usar PostGIS).
7. `import { PrismaClient }` en Domain o Application. Las capas las hace cumplir `npm run arch:check -w @agroconnect/api`.
8. Tablas HTML en Notion (causan timeout; se escribe en Markdown).
9. `prisma db push` en producción (usar `prisma migrate`).
10. Desactivar reglas de lint sin una justificación documentada.

## 13. Comandos de verificación (antes de cada commit y de cada PR)

Son los que ejecuta el CI. Se lanzan desde la raíz del repositorio (no existe `backend/`). Los pasos con base de datos necesitan PostgreSQL + PostGIS: ver [`guia-arranque-postgis.md`](guia-arranque-postgis.md).

```bash
# Dependencias y contratos
npm ci
npm run build -w @agroconnect/contracts

# API (job `api`)
npm run prisma:generate -w @agroconnect/api
npm run lint -w @agroconnect/api                # 0 errores
npm run typecheck -w @agroconnect/api           # tsc --noEmit
npm run arch:check -w @agroconnect/api          # reglas de capas (dependency-cruiser)
npm run prisma:deploy -w @agroconnect/api       # migra la base de pruebas (DATABASE_URL)
npm run test:coverage -w @agroconnect/api       # cobertura >= 80 % (TEST_DATABASE_URL)
npm run build -w @agroconnect/api               # nest build: el CI no lo corre, Render sí

# Frontend (job `frontend`)
npm run lint -w agroconnect-frontend            # 0 errores y 0 advertencias
npx tsc -b                                      # ejecutar dentro de frontend/
npm run test:coverage -w agroconnect-frontend   # cobertura >= 80 % (lógica crítica)
npm run build -w agroconnect-frontend
npm run test:preview -w agroconnect-frontend    # humo del build (requiere Chromium de Playwright)
npm run test:e2e -w agroconnect-frontend        # E2E con Playwright (levanta API y frontend)

# Contratos y alineación (jobs `contracts` y `alignment`)
npm run check:drift                             # el OpenAPI coincide con los esquemas Zod
npm run check:api-types -w agroconnect-frontend
node tools/alignment-check/check-alignment.mjs --ci

# Seguridad y base de datos
npm audit --audit-level=critical                # 0 vulnerabilidades críticas (igual que el CI)
npm run prisma:status -w @agroconnect/api       # prisma migrate status (DATABASE_URL)

# Trazabilidad (solo si cambias RF, CU o HU)
python3 scripts/build_traceability_matrix.py --check
```

### Orden de ejecución recomendado
1. Contratos (`npm run build -w @agroconnect/contracts`), porque el API y el frontend los consumen.
2. Lint (rápido, falla primero).
3. Tipos (`typecheck` en el API, `tsc -b` en el frontend) y `arch:check`.
4. Pruebas con cobertura.
5. Build.
6. `npm audit --audit-level=critical`.
7. `check:drift`, `check:api-types` y la alineación.
8. `prisma:status` (sincronía con la base de datos).

## Historial de cambios
- **2.0 (2026-12-05)**: el contrato pasa a versionarse en `docs/SPEC.md`; antes vivía en una copia local fuera de Git, sin número de versión. Backend NestJS 11 en lugar de Express (retirado el 2026-11-02, PR #80). Pruebas, ramas, logging, errores, CI/CD y comandos alineados con el repositorio. El CI/CD separa el estado actual del objetivo pendiente. Se retiran los datos operativos del equipo.
