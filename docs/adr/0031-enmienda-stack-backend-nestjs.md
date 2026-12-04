# ADR-031 — Enmienda de ADR-009: estado real del stack NestJS y fronteras entre módulos

- **Estado:** Propuesta (pendiente de aprobación del equipo)
- **Fecha:** 2026-12-03
- **Autor:** Scrum Master y responsable de backend y arquitectura
- **Decisores:** Equipo AgroConnect (aprobación pendiente por Pull Request)
- **Relacionado:** [ADR-008](0008-monolito-modular.md) (brecha registrada), [ADR-009](0009-stack-backend-nestjs.md) (enmendado en parte, no reemplazado), [ADR-010](0010-estrategia-de-sesion.md), [ADR-011](0011-politica-poliglota.md), [ADR-014](0014-servicio-agro-intelligence-python.md), [ADR-015](0015-monorepo-contract-first.md), [ADR-025](0025-tipos-openapi-sin-cliente-runtime.md); tarea Jira SCRUM-32
- **Alcance de la enmienda:** líneas 43-48 de ADR-009. El resto de ADR-009 (runtime, framework, Prisma, Zod 4 y pruebas) sigue vigente.
- **Convención de citas:** `archivo:línea` sobre el commit `c3d7538`, verificado el 2026-12-03. `ADR-009:45` es la línea 45 de `0009-stack-backend-nestjs.md`. «SPEC» es el documento interno del proyecto (no versionado).

## 1. Resumen

ADR-009 prometía 18 piezas del stack NestJS. Hoy 7 están implementadas, 4 se sustituyeron con la misma intención, 5 se difirieron con un disparador y 2 son deuda real (§5.1). Esta enmienda corrige el estado de ADR-009 sin instalar nada (opción B). La brecha con ADR-008 (fachada pública por módulo) se decide aparte en [ADR-032](0032-fachada-publica-por-modulo.md).

## 2. Contexto y problema

### Qué prometía ADR-009 y qué existe hoy

ADR-008 y ADR-009 se aceptaron el 2026-10-22. ADR-009 fijó NestJS 11, Prisma 7 y Node 24 y enumeró en las líneas 40-49 las piezas del stack. ADR-008 fijó un monolito modular con una fachada pública por módulo. Lo verificado en el código:

- `apps/api` tiene 4 módulos de negocio: `identity`, `geography`, `marketplace` y `uploads`. Cubren autenticación y usuarios (RF-01 a RF-03 de M01 y RF-05 a RF-09 de M02), M03 y la base de M16. Ninguno de los otros módulos funcionales (M04 a M15 y M17) tiene un módulo propio en `apps/api`.
- ADR-009 nombra 8 librerías: `nestjs-zod` y `@nestjs/swagger` (`ADR-009:43`), `pg-boss` y `@nestjs/schedule` (`ADR-009:45`), `@nestjs/event-emitter` (`ADR-009:46`), `@nestjs/websockets` (`ADR-009:47`), `nestjs-pino` y Sentry (`ADR-009:48`). Ninguna está en `apps/api/package.json`, en otro `package.json` del monorepo ni en `node_modules`, y ningún archivo de `apps/api/src`, `apps/api/tests` o `apps/api/scripts` las importa. `@nestjs/websockets` aparece en `package-lock.json:5372,5383` solo como peer opcional de `@nestjs/core`.
- ADR-009 promete `/health` y `/ready` (`ADR-009:48`). La API expone `/health` y `/health/ready`.
- ADR-008 pide una API pública (`index.ts`) por módulo (`ADR-008:25`) y que ningún módulo importe repositorios, entidades ni tablas de otro (`ADR-008:30`). Bajo `apps/api/src/modules/` hay 0 archivos `index.ts`, y `geography`, `marketplace` y `uploads` importan 13 veces la capa `presentation` de `identity`.
- El gate de arquitectura pasa (`npm run arch:check`: 0 violaciones, 130 módulos, 425 dependencias) porque sus 8 reglas (`apps/api/.dependency-cruiser.js:17-119`) cubren las capas dentro de cada módulo, los ciclos, el uso del cliente Prisma y la dirección entre `shared`, `docs`, `health` y los módulos. Ninguna impide que un módulo de negocio importe el interior de otro.
- Otros documentos dependen de piezas que no existen: `ADR-011:35` (Socket.IO para M05), `ADR-011:38` y `ADR-014:27` (pg-boss), y `README.md:97` (Outbox como «patrón aplicado»).

### Fuerzas y restricciones

- **Técnicas.** Render free con 512 MB y suspensión por inactividad (`ADR-008:16`, `render.yaml:11`). P95 de la API menor a 300 ms (SPEC §10). Cola sobre PostgreSQL, sin Redis (`ADR-009:45`). Un solo contrato OpenAPI, generado desde `packages/contracts` (ADR-015, ADR-025). GPS de fincas, datos financieros y PII no salen a la nube (SPEC §5). El ambiente de datos objetivo pasa a Docker (`ADR-030:23`).
- **De negocio.** Ningún caso de uso implementado usa cola, eventos, tareas programadas ni tiempo real. Los requisitos que sí los necesitan (§5.3) todavía no tienen código.
- **De equipo y calendario.** 4 personas (`ADR-008:14`) y entregas por sprint. SCRUM-32 (Sprint 13, AC-S13-12) pide definir la estructura backend por módulos y revisar seguridad, validaciones, errores y clean code, con evidencia verificable y revisión de otro integrante.

### Problema

Un ADR aceptado que promete 8 librerías ausentes y una frontera entre módulos que nadie hace cumplir induce a error a quien lo lee: un integrante nuevo, un revisor o una auditoría. Además oculta la deuda real (monitoreo de errores y trazabilidad de logs) y no dice cuándo se construirán las piezas pendientes. `ADR-029:38` ya cerró un caso análogo en el modelo de datos («deuda de diseño objetivo no implementado»). Falta hacerlo para el stack del backend.

## 3. Drivers de decisión (ISO/IEC 25010)

| Prioridad | Atributo | Por qué pesa en esta decisión |
|---|---|---|
| 1 | Mantenibilidad (analizabilidad, modularidad) | El documento debe describir el código real, y una herramienta, no la disciplina de cada PR, debe verificar la frontera entre módulos. |
| 2 | Seguridad (confidencialidad, responsabilidad) | `SessionAuthGuard` protege toda la API (ADR-010). Un SDK de errores en la nube podría recibir GPS de fincas o PII (SPEC §5). |
| 3 | Fiabilidad (madurez, capacidad de recuperación) | Sin agregación de errores ni correlación completa de logs, un fallo se diagnostica leyendo logs a mano. Una cola durable solo aporta cuando existe un trabajo que la necesite. |
| 4 | Eficiencia de desempeño y escalabilidad | Render free con 512 MB y P95 menor a 300 ms: cada dependencia o worker consume memoria y tiempo de arranque. Las fronteras limpias son lo que permite extraer un módulo más adelante (`ADR-008:53`). |
| 5 | Compatibilidad | Un solo OpenAPI, el de `packages/contracts`. |
| 6 | Capacidad de prueba | El código nuevo cuenta para el umbral global de cobertura del 80 % (`apps/api/jest.config.js:21-28`). |

El orden refleja qué cuesta más si la decisión sale mal: un documento falso o un control de acceso mal movido pesan más que una dependencia de más. Fuera de ISO, el proyecto exige trazabilidad entre requisitos y código (RF/CU a módulo) y un costo de cambio bajo.

## 4. Opciones consideradas

### Opción A. Dejar ADR-009 sin tocar

**A favor**

- Costo cero y sin discusión con el equipo.
- ADR-009 sigue como lista de intención: lo ausente es lo que se planeó construir.

**En contra**

- 0 de 8 librerías presentes y una ruta distinta (`/health/ready` en lugar de `/ready`). Quien contraste ADR y código ve la diferencia sin explicación en el documento.
- ADR-011 y ADR-014 siguen apoyados en Socket.IO y pg-boss sin un criterio de cuándo existirán.
- La deuda real y la brecha de fronteras no figuran en ningún documento, así que no tienen indicador ni responsable.
- SCRUM-32 pide evidencia verificable. Con A no hay documento que relacione estructura por módulos, código y frontera.

### Opción B. Enmendar con este ADR (elegida)

**A favor**

- Un estado verificado por pieza, con `archivo:línea`, y un disparador por cada pieza diferida.
- ADR-009 conserva su fecha y su razonamiento. No se reescribe la historia.
- La deuda y la brecha quedan con indicador medible: 3 logs sin correlationId y 13 importaciones entre módulos.
- Costo bajo: un archivo y una fila de índice, sin cambios de código ni de dependencias.

**En contra**

- Un documento más que mantener. La tabla envejece si nadie la revisa al tocar dependencias, y el control de §7 es manual.
- Hasta que se acepte y se enlace, quien lea solo ADR-009 sigue viendo lo prometido.
- Diferir traslada la decisión: cuando lleguen M05, M07 o M17 habrá que tomarla bajo la presión del calendario.
- La deuda real queda registrada y sigue abierta. Sin Sentry ni correlationId completo, los errores 5xx se diagnostican leyendo logs.

### Opción C. Instalar las librerías prometidas

**A favor**

- ADR-009 quedaría literalmente cierto, sin enmienda.
- `nestjs-pino` cerraría la deuda de correlationId: según su documentación, enlaza `req.id` a cada log de la petición con `AsyncLocalStorage`.
- `pg-boss` trae programación por cron (`boss.schedule`) y reintentos con retroceso, según su documentación. M14, M15 y M17 podrían necesitarlos.

**En contra**

- 8 dependencias directas nuevas sobre 23 de producción (+35 %). Cuatro (`pg-boss`, `@nestjs/schedule`, `@nestjs/event-emitter`, `@nestjs/websockets`) no tendrían consumidor: 0 controllers, casos de uso o módulos usan colas, tareas programadas, eventos o sockets. Tres (`nestjs-zod`, `@nestjs/swagger`, `nestjs-pino`) duplicarían lo que ya existe. Solo Sentry cubre un vacío real. Cada una entra a Dependabot (`.github/dependabot.yml:12-13`) y a `npm audit`.
- `@nestjs/swagger` produce su propio documento OpenAPI. Mantenerlo junto a `packages/contracts/openapi.json`, que protegen `check:drift` y `check:api-types`, obliga a decidir cuál manda. `nestjs-zod` cubriría una necesidad que ya resuelve un pipe propio de 17 líneas (`apps/api/src/shared/http/zod-validation.pipe.ts:26-42`).
- Si el worker de pg-boss o un cron de `@nestjs/schedule` corre en el mismo proceso de la API, no se ejecuta mientras Render free suspende el servicio (`ADR-008:16`). Ningún ADR define dónde correría un worker; solo `ADR-014:28` lo menciona. Se instalaría una garantía que el hosting actual no puede cumplir.
- Un SaaS de errores en la nube choca con SPEC §5 si recibe GPS de fincas, datos financieros o PII. Instalar Sentry sin decidir qué se envía agrega un riesgo de fuga de datos sensibles y deja la decisión de diseño sin resolver.
- El código nuevo cuenta para el umbral del 80 %, y la configuración se rehace si el ambiente objetivo cambia (`ADR-030:23`).

## 5. Decisión

**Se elige la opción B.** Este ADR enmienda las líneas 43-48 de ADR-009 con la clasificación de §5.1. No instala ni cambia código.

Desde su aceptación, el equipo se compromete a:

1. Tomar §5.1 y §5.3 como referencia del estado del stack y de cuándo retomar cada pieza diferida.
2. Instalar una pieza diferida solo con un ADR propio que cite su disparador y responda las preguntas de §5.3.
3. Mantener abierta la deuda real de §5.4, con su indicador, hasta cerrarla con un ADR o una tarea.
4. Cerrar la brecha de fachada pública por módulo (ADR-032) antes de crear el siguiente módulo de negocio.

### Justificación técnica

1. Cada sustitución conserva la intención de la pieza original. Sus controles y sus límites están en §5.1 y §5.2.
2. Cuatro de las cinco piezas diferidas (cola, tareas programadas, eventos y sockets) no tienen consumidor: 0 usos en `src`, `tests` y `scripts`. Instalarlas crearía código sin uso real que probar. El multi-schema sí tiene candidatos hoy, porque los 11 modelos de Prisma comparten un schema. Se difiere porque mover tablas con datos exige migrarlas y el ambiente de datos objetivo cambia (`ADR-030:23`): hacerlo antes duplicaría la migración.
3. `ADR-009:43` pide `@nestjs/swagger` y a la vez «generado desde `packages/contracts`». Mantener un OpenAPI de cada origen dejaría dos fuentes para el mismo contrato. El contract-first de ADR-015 y ADR-025 ya tiene su gate, y esa es la fuente que se conserva.
4. En Render free, un cron o un worker en el proceso de la API no corre con el servicio suspendido, y ningún ADR dice dónde correría un worker. Retomar esas piezas exige resolver primero el hosting.

### Justificación económica

- **Costo de B:** un archivo y una fila de índice. Sin cambios de código ni de dependencias, así que sin riesgo de regresión.
- **Costo de C:** 8 dependencias directas nuevas (23 a 31, +35 %). Cada una suma configuración, pruebas para el umbral del 80 %, seguimiento en Dependabot y `npm audit`. No se midió su efecto en memoria ni en arranque porque no se instalaron. Con 512 MB, esa medición sería obligatoria antes de adoptar cualquiera.
- **Costo de diferir:** la decisión de cada pieza se toma en el sprint en que llegue su requisito. Los disparadores y las preguntas de §5.3 acotan ese costo.

### 5.1 Clasificación de las piezas de ADR-009

Las líneas 40-54 de ADR-009 se descomponen en 18 piezas: 7 implementadas, 4 sustituidas, 5 diferidas y 2 de deuda real.

**Implementadas (7)**

- **Runtime, framework y lenguaje (`ADR-009:40-42`).** Node.js 24: `engines.node >=24` en `apps/api/package.json:7-9`, además de `.nvmrc`, `.github/workflows/ci.yml:21` y `render.yaml:24-25`. NestJS 11 con `@nestjs/platform-express`: `apps/api/package.json:38,40`. TypeScript strict: `packages/config/tsconfig.base.json:4`.
- **Zod 4 (`ADR-009:43`).** `zod ^4.6.5` en `apps/api/package.json:57`.
- **Prisma 7 con `@prisma/adapter-pg` (`ADR-009:44`).** `apps/api/package.json:43-44`. `PrismaPg` en `apps/api/src/prisma/prisma.service.ts:27-29`.
- **`/health` y `/ready` (`ADR-009:48`).** `GET /health` (`apps/api/src/health/health.controller.ts:21`) y `GET /health/ready` (`apps/api/src/health/health.controller.ts:30`), fuera del prefijo global (`apps/api/src/main.ts:30-32`). Render sondea `/health` (`render.yaml:20`). La ruta de readiness es `/health/ready`, no `/ready`.
- **correlationId en la capa HTTP (`ADR-009:48`).** El middleware genera o valida el id y lo devuelve en `x-correlation-id` (`apps/api/src/shared/http/correlation-id.middleware.ts:21-28`). `pino-http` lo usa como `req.id` (`apps/api/src/shared/logger/request-logger.middleware.ts:29-32`). El filtro global lo agrega a sus logs y a la respuesta de error (`apps/api/src/shared/errors/all-exceptions.filter.ts:55,84,97,115,160`).
- **Pruebas (`ADR-009:49`).** `jest ^30.5.2`, `@swc/jest`, `supertest` y `testcontainers` en `apps/api/package.json:63,77,81,82`. Transform SWC en `apps/api/jest.config.js:34-47`. Supertest en 8 archivos de prueba. Testcontainers con PostGIS en `apps/api/tests/integration/postgis.testcontainers.test.ts`.
- **Migración incremental (`ADR-009:51-54`).** Completada. El backend Express se retiró (ADR-016, D2) y los 4 módulos viven en `apps/api`.

**Sustituidas (4)**

- **`nestjs-zod` (`ADR-009:43`), sustituida por un `ZodValidationPipe` propio** (`apps/api/src/shared/http/zod-validation.pipe.ts:26-42`). Lo aplican 16 de 16 `@Body` y 5 de 5 `@Query` de los controllers. Los 8 `@Param` usan `ParseUUIDPipe`.
- **`@nestjs/swagger` (`ADR-009:43`), sustituida por OpenAPI generado desde `packages/contracts`.** El documento sale de los esquemas Zod (`packages/contracts/package.json:28`). El CI verifica su sincronía con `check:drift` (`.github/workflows/ci.yml:276-277`) y los tipos del frontend con `check:api-types` (`.github/workflows/ci.yml:279-280`, ADR-025). La interfaz es `swagger-ui-express` (`apps/api/src/docs/docs.controller.ts:3,55`) sobre ese JSON (`apps/api/src/docs/openapi-source.ts:13`).
- **`nestjs-pino` (`ADR-009:48`), sustituida por `pino`, `pino-http` y un `PinoNestLogger` propio.** Dependencias en `apps/api/package.json:52-53`. Logger con redacción de PII (`apps/api/src/shared/logger/logger.ts:9-55`), log HTTP (`apps/api/src/shared/logger/request-logger.middleware.ts:11-41`) y puente hacia Nest (`apps/api/src/shared/logger/nest-logger.service.ts:11-36`, activado en `apps/api/src/main.ts:22`).
- **TypedSQL para PostGIS (`ADR-009:44`), sustituido por SQL con tagged templates.** No existe `apps/api/prisma/sql/` ni la preview `typedSql` (`apps/api/prisma/schema.prisma:1-9`). PostGIS se consulta con `$queryRaw`, `$executeRaw` y fragmentos `Prisma.sql` con parámetros vinculados (`apps/api/src/modules/geography/infrastructure/repositories/PrismaPlotRepository.ts:60,94-202`).

**Diferidas (5).** El disparador de cada una está en §5.3.

- **`pg-boss` (`ADR-009:45`).** 0 usos. El único trabajo asíncrono es el correo de verificación, lanzado sin cola ni reintento (`apps/api/src/modules/identity/presentation/controllers/AuthController.ts:89-96`).
- **`@nestjs/schedule` (`ADR-009:45`).** 0 usos. No hay tareas periódicas: `cron`, `setInterval`, `@Cron`, `@Interval` y `ScheduleModule` tienen 0 coincidencias en `apps/api/src` y `apps/api/scripts`.
- **`@nestjs/event-emitter` y outbox transaccional (`ADR-009:46`).** 0 usos. No hay eventos de dominio ni outbox en `apps/api/src` ni en `apps/api/prisma`. La tabla `sync_events` (`database/commercial/actualizaciones/001_sincronizacion_y_redundancias.sql:194-205`) lleva cambios hacia MongoDB (`ADR-030:21`) y no comunica módulos de la API.
- **`@nestjs/websockets` con Socket.IO (`ADR-009:47`).** 0 usos y no está instalado.
- **Prisma multi-schema (`ADR-009:44`).** Un solo schema, elegido por `DATABASE_SCHEMA` (`apps/api/src/prisma/prisma.service.ts:27-29`, `render.yaml:28-29`). `apps/api/prisma/schema.prisma:1-9` no declara `previewFeatures` ni `schemas`, y hay 0 `@@schema`: los 11 modelos de `identity`, `marketplace` y `geography` conviven en ese schema. Es la misma brecha que `ADR-008:24` (schema lógico por módulo).

**Deuda real (2).** El camino de cierre está en §5.4.

- **correlationId fuera de la capa HTTP (`ADR-009:48`).** Tres puntos de log no llevan el id: `apps/api/src/modules/identity/presentation/controllers/AuthController.ts:95`, `apps/api/src/modules/geography/infrastructure/repositories/PrismaPlotRepository.ts:255` y `apps/api/src/modules/geography/infrastructure/repositories/PrismaPlotRepository.ts:266`. `logger` es un singleton de módulo (`apps/api/src/shared/logger/logger.ts:33`) y no hay `AsyncLocalStorage` en `src`, `tests` ni `scripts`. Los casos de uso tampoco pueden registrar logs: la regla `application-no-infrastructure-dependencies` les prohíbe importar `shared/logger` (`apps/api/.dependency-cruiser.js:48-54`), y no existe un puerto de logging.
- **Sentry (`ADR-009:48`).** 0 referencias en `package.json`, lockfile y código. Los errores 5xx quedan solo en el log estructurado (`apps/api/src/shared/errors/all-exceptions.filter.ts:84,97,115,160`), y el repositorio no contiene agregación ni alertas.

### 5.2 Límites de las sustituciones

- **Validación.** El pipe se aplica a mano en cada parámetro. Hoy cubre los 16 `@Body` y los 5 `@Query`. Ninguna regla de ESLint (`apps/api/.eslintrc.cjs`) ni prueba genérica exige que un endpoint nuevo lo use, así que un `@Body` sin pipe pasaría el CI.
- **OpenAPI.** `check:drift` compara `packages/contracts/openapi.json` con los esquemas Zod (`packages/contracts/scripts/check-drift.ts`), no con las rutas ni los códigos de respuesta de los controllers. La conformidad de las respuestas solo se prueba para parcelas, productos y usuarios administrables (`apps/api/tests/integration/plots.e2e.test.ts:162,288,304`, `apps/api/tests/integration/products.e2e.test.ts:171`, `apps/api/tests/integration/adminUsers.e2e.test.ts:209`). Un controller puede divergir del contrato sin que `check:drift` ni `check:api-types` lo detecten.
- **SQL de PostGIS.** Sin TypedSQL, los resultados se tipan a mano (`$queryRaw<PlotRow[]>` en `apps/api/src/modules/geography/infrastructure/repositories/PrismaPlotRepository.ts:94`) y el compilador no valida el SQL. Lo cubren `apps/api/tests/integration/postgis.testcontainers.test.ts` y `apps/api/tests/integration/plots.e2e.test.ts`, que corren contra PostGIS real.
- **Logger.** `PinoNestLogger` no enlaza el contexto de la petición con cada log (§5.4).

### 5.3 Disparadores de las piezas diferidas

Una pieza diferida se retoma cuando se cumple su disparador. Los requisitos y casos de uso salen de `docs/matriz_trazabilidad_completa.md`.

| Pieza | Se retoma cuando | Requisitos y casos de uso que la activan | Resolver antes de instalar |
|---|---|---|---|
| `pg-boss` | Una HU de sprint necesita que un trabajo sobreviva a un reinicio o se reintente con retroceso | Job hacia `agro-intelligence` (`ADR-014:27`). CU#54 SMS por alerta crítica (M14). CU#59, CU#60 y CU#61, pagos con PSE, Nequi y Daviplata (M15). Reintento del correo de verificación (`apps/api/src/modules/identity/presentation/controllers/AuthController.ts:89-96`) | Dónde corre el worker: ningún ADR lo define (solo `ADR-014:28` lo menciona) y Render free suspende el proceso (`ADR-008:16`). Medir memoria con la cola activa |
| `@nestjs/schedule` | Una HU necesita evaluar algo por reloj | HU64 alertas escalonadas de vencimiento y RF-66 fechas de cosecha y caducidad (M17, CU#66). RF-19 alertas de stock mínimo, si se evalúan por tiempo (M04, CU#27) | Si se adopta pg-boss, `boss.schedule(nombre, cron, datos, opciones)` ya programa por cron (documentación de pg-boss) y `@nestjs/schedule` sobra. `ADR-011:38` ya asigna esas alertas a pg-boss. Un temporizador en el proceso no corre con el servicio suspendido |
| `@nestjs/event-emitter` y outbox | El primer caso de uso que, al confirmar su operación, deba provocar un efecto en otro módulo fuera de su transacción | CU#33 confirmar pedido (M07) hacia CU#28 notificaciones del sistema (M01) o hacia RF-19 alertas de stock mínimo (M04) | Si basta la fachada síncrona (`ADR-008:27`) o un disparador de base de datos, como en `ADR-030:16-19`. La fachada de §5.6 debe existir antes, porque define qué módulo publica y cuál escucha |
| `@nestjs/websockets` con Socket.IO | Empieza M05, o se implementa seguimiento en tiempo real | RF-20 mensajería interna y RF-22 notificaciones de mensajes (M05; CU#13, CU#14, CU#42). CU#65 seguimiento en tiempo real del transportista (M16, HU60). `ADR-011:35` asigna M05 a Socket.IO | Si CU#65 se resuelve con consultas periódicas o SSE, más simples que sockets. Cuántas conexiones simultáneas soporta un servicio de 512 MB (medir) |
| Prisma multi-schema | Se define el esquema de producción en Docker (`ADR-030:23`) o se integran a la API las tablas del modelo comercial (ADR-029), lo que ocurra primero | Modelo comercial de `database/commercial` (ADR-029): pedidos (M07), inventario (M04), logística (M06) | Migrar los 11 modelos actuales a schemas por módulo implica mover datos y cambiar `PrismaPg`, que hoy recibe un único `schema` (`apps/api/src/prisma/prisma.service.ts:27-29`). Decidir si los schemas se crean desde el inicio en el ambiente Docker, para no migrar dos veces |

### 5.4 Deuda real y camino de cierre

**Monitoreo de errores (Sentry)**

- Requisitos relacionados: RF-31 Monitoreo del sistema y RF-33 Gestión de incidencias (CU#31, M09). Ninguno exige un SDK de errores. La promesa viene de `ADR-009:48` y de SPEC §8 y §9.
- Restricción: SPEC §5 impide enviar GPS de fincas, datos financieros y PII a servicios en la nube. La regla menciona procesamiento con IA (Ollama) y aquí se aplica por analogía. La decisión pendiente es qué se envía: reutilizar la lista de redacción de `apps/api/src/shared/logger/logger.ts:9-31` y no capturar cuerpos de petición.
- Siguiente paso: un ADR propio que compare un SaaS, una opción autoalojada y solo logs con alerta. Las cifras externas (cuotas, precios) se verifican en la ficha del proveedor antes de decidir.
- Prioridad: antes del primer despliegue para usuarios fuera del equipo (fecha que fija el equipo).

**correlationId en el resto de los logs**

- Hoy el impacto es bajo: son 3 logs fuera de la ruta HTTP. Crece con el primer log de diagnóstico en un caso de uso o repositorio, que además exige un puerto de logging en `application`.
- Opciones, sin decidir aquí. (1) `AsyncLocalStorage` propio, con la opción `mixin` de pino para agregar el id a cada log. No suma dependencias, y `mixin` existe en el pino instalado (10.4.0, `node_modules/pino/pino.d.ts:406`); hay que escribir y probar ese código. (2) `nestjs-pino`, que según su documentación enlaza `req.id` con `AsyncLocalStorage`, pero reemplaza `requestLogger` y `PinoNestLogger` y suma una dependencia.
- Recomendación provisional del autor: la opción 1, por costo. Se confirma cuando se escriba el primer log en un caso de uso.
- Indicador: logs sin correlationId fuera del middleware y del filtro. Hoy 3, meta 0.

### 5.5 Mapa vigente de módulos

```mermaid
flowchart TB
  APP["AppModule (app.module.ts)<br/>CsrfGuard global, AllExceptionsFilter"]

  subgraph NEG["Módulos de negocio: apps/api/src/modules"]
    subgraph IDN["identity (M01 y M02)"]
      IDP["presentation<br/>3 controllers, 3 guards, cookies"]
      IDA["application<br/>14 casos de uso"]
      IDD["domain<br/>entidades, VOs, puertos"]
      IDI["infrastructure<br/>Prisma, Argon2, JWT, SMTP"]
    end
    subgraph GEO["geography (base de M16)"]
      GEP["presentation<br/>PlotController"]
      GEA["application<br/>6 casos de uso"]
      GED["domain<br/>Plot, PlotGeometry, puerto"]
      GEI["infrastructure<br/>PrismaPlotRepository, PostGIS"]
    end
    subgraph MKT["marketplace (M03)"]
      MKP["presentation<br/>ProductController"]
      MKA["application<br/>5 casos de uso"]
      MKD["domain<br/>Product, puerto"]
      MKI["infrastructure<br/>PrismaProductRepository"]
    end
    subgraph UPL["uploads (soporte de M03)"]
      UPP["presentation<br/>UploadController"]
      UPA["application<br/>1 caso de uso"]
    end
  end

  subgraph TRA["Transversales"]
    SHA["shared<br/>config, errors, http, infrastructure, logger"]
    PRI["prisma<br/>PrismaModule global"]
    HEA["health<br/>GET /health, GET /health/ready"]
    DOC["docs<br/>GET /docs, swagger-ui-express"]
  end

  CON["packages/contracts<br/>esquemas Zod y openapi.json"]
  DB[("PostgreSQL + PostGIS")]

  APP --> NEG
  APP --> TRA

  IDP --> IDA --> IDD
  IDI --> IDD
  GEP --> GEA --> GED
  GEI --> GED
  MKP --> MKA --> MKD
  MKI --> MKD
  UPP --> UPA

  GEP ==>|"6 imports"| IDP
  MKP ==>|"4 imports"| IDP
  UPP ==>|"3 imports"| IDP

  IDI --> PRI
  GEI --> PRI
  MKI --> PRI
  PRI --> DB

  IDP -.-> CON
  GEP -.-> CON
  MKP -.-> CON
  DOC -.-> CON

  classDef brecha fill:#fff7ed,stroke:#b45309,stroke-width:2px
  classDef transversal fill:#f3f4f6,stroke:#6b7280
  class IDP brecha
  class SHA,PRI,HEA,DOC transversal
```

Trazo grueso: importaciones entre módulos, la brecha de ADR-008 (ADR-032). Nodo resaltado: la capa de `identity` que los otros módulos usan sin fachada. Punteado: consumo de `packages/contracts`. Dentro de cada módulo, las flechas siguen la regla de dependencia que hacen cumplir las 8 reglas del cruiser. Los esquemas Zod se importan solo desde `presentation`; `docs` lee `openapi.json` del disco (`apps/api/src/docs/openapi-source.ts:13`).

| Módulo | Capas | Contenido verificado | Trazabilidad de referencia (a validar por el equipo) |
|---|---|---|---|
| `identity` | 4 | `presentation`: 3 controllers (Auth, Profile, AdminUser), 3 guards (AuthThrottler, Roles, SessionAuth), decorador `@Roles` y manejo de cookies. `application`: 14 casos de uso. `domain`: 8 entidades, 4 value objects, 6 puertos y errores. `infrastructure`: 3 repositorios Prisma, Argon2 con respaldo bcrypt, JWT, SMTP y correo a archivo | RF-01 a RF-03 (M01), RF-05 a RF-09 (M02). CU#01, CU#02, CU#15, CU#22, CU#23 |
| `geography` | 4 | `PlotController`. 6 casos de uso. `Plot`, `PlotGeometry` y `PlotRepository`. `PrismaPlotRepository` con PostGIS | RF-61, RF-62 (M16). CU#39, CU#63 |
| `marketplace` | 4 | `ProductController`. 5 casos de uso. `Product` y `ProductRepository`. `PrismaProductRepository` | RF-11, RF-12 (M03). CU#24 |
| `uploads` | 2, sin `domain` ni `infrastructure` | `UploadController` y `GenerateUploadSignatureUseCase` (firma de subida a Cloudinary, ADR-021) | Soporte de M03 |
| Transversales | n/a | `shared` (config, errors, http, infrastructure, logger), `prisma` (`@Global`), `health` y `docs` | Ninguna |

### 5.6 Brecha de ADR-008: fachada pública por módulo

La brecha entre ADR-008 y el código (0 `index.ts` por módulo, 13 importaciones a `identity/presentation/**` y ninguna regla de dependency-cruiser entre módulos) queda registrada aquí y se decide aparte, en [ADR-032](0032-fachada-publica-por-modulo.md), porque cambia el control de acceso de toda la API y necesita sus propias dos revisiones. Esta enmienda no depende de esa decisión.

### 5.7 Documentos que esta enmienda no modifica

1. `docs/adr/0009-stack-backend-nestjs.md`: su cabecera no enlaza esta enmienda hasta que se acepte.
2. `docs/adr/0011-politica-poliglota.md:35,38` y `docs/adr/0014-servicio-agro-intelligence-python.md:27`: dependen de Socket.IO y pg-boss. Su plazo pasa a regirse por §5.3.
3. `README.md:97`: presenta Outbox como patrón aplicado, y no hay outbox en la API.
4. `apps/api/package.json:5`: dice «migración progresiva del backend Express legacy (Strangler Fig)», y el legacy se retiró (ADR-016, D2).

Observación adicional, fuera de alcance: `apps/api/src/app.module.ts:41` registra `JwtModule` de `@nestjs/jwt` y ningún archivo de `apps/api/src` usa `JwtService`. Los tokens se firman con `jsonwebtoken` (`apps/api/src/modules/identity/infrastructure/services/JwtTokenService.ts:2`). Ya existe una dependencia sin consumidor, lo que ilustra el costo de la opción C.

## 6. Consecuencias

### Positivas

- El stack documentado coincide con `package.json` y con el código en las 18 piezas verificadas. Las 8 librerías y las fronteras entre módulos se comprueban con los comandos de §7.
- No se instalan 7 dependencias que hoy no aportan (4 sin consumidor y 3 que duplican lo existente), con su costo de configuración, pruebas, auditoría y memoria en un servicio de 512 MB.
- El OpenAPI conserva una sola fuente, `packages/contracts`, protegida por `check:drift` y `check:api-types`.
- Cada pieza diferida queda atada a requisitos y casos de uso. ADR-011 y ADR-014 dejan de apoyarse en piezas sin criterio de llegada.
- La deuda real y la brecha de fronteras tienen indicador numérico (3 logs, 13 importaciones) y un experimento que cualquiera puede repetir.

### Negativas

- Un documento más que mantener. La tabla de §5.1 envejece si nadie la revisa al agregar o quitar dependencias, y el control de §7 es manual.
- La deuda real queda registrada y abierta. Sin Sentry ni correlationId completo, un error 5xx se diagnostica leyendo logs, y el riesgo sube cuando haya usuarios fuera del equipo.
- Diferir mueve la decisión de cada pieza al sprint en que llegue su requisito, con menos margen. La pregunta más difícil, dónde correría un worker, sigue sin respuesta.
- Hasta que se acepte y se enlace, ADR-009 sigue mostrando lo prometido.
- Dos sustituciones pierden una garantía que la librería original daba (§5.2): la validación queda sin gate y el OpenAPI sin verificación contra las rutas.
- El plan de ADR-032 toca el guard de sesión. Sin pruebas de regresión, puede romper la autenticación de toda la API.

### Deuda técnica asumida

| Deuda | Indicador hoy | Meta | Cuándo se prioriza |
|---|---|---|---|
| Sin agregación de errores | 0 SDK de errores en el repositorio | Decisión documentada y SDK configurado sin PII ni GPS | Antes del primer despliegue para usuarios fuera del equipo |
| correlationId parcial | 3 logs sin id fuera del middleware y del filtro | 0 | Al escribir el primer log en un caso de uso o repositorio nuevo |
| Fronteras sin control | 13 importaciones entre módulos, 0 `index.ts` | 0 y regla en `error` | Antes de crear el siguiente módulo de negocio, que copiaría el patrón |
| Documentos desalineados | 4 (§5.7) | 0 | Al aceptar esta enmienda |
| Límites de las sustituciones | Validación sin gate y OpenAPI sin verificación de rutas (§5.2) | Un gate por cada límite | Sin fecha. Revisar al cerrar SCRUM-32 |

## 7. Cumplimiento

### 7.1 Controles

| Control | Cómo se verifica | Meta | Dónde corre |
|---|---|---|---|
| Estado del stack | Primer comando de abajo | 0 coincidencias mientras las 8 piezas sigan diferidas, sustituidas o en deuda. Si aparece una, el mismo PR actualiza su fila de §5.1 | Revisión de PR |
| Fronteras entre módulos | `npm run arch:check -w @agroconnect/api` | Hoy 0 violaciones con 8 reglas. Tras el plan: 9 reglas y 0 violaciones | Job `api`, `.github/workflows/ci.yml:72-73` |
| Contrato único | `check:drift` y `check:api-types` | En verde | Job `contracts`, `.github/workflows/ci.yml:260-280` |
| Cobertura | `npm run test:coverage` | 80 % global o más | `.github/workflows/ci.yml:82-83`, `apps/api/jest.config.js:21-28` |
| correlationId | Prueba de integración que envía `x-correlation-id` y comprueba que un log de repositorio lo incluye | 0 logs sin id fuera del middleware y del filtro | A escribir al cerrar la deuda |
| Disparadores | Al planificar cada sprint, revisar §5.3 si una HU trata de mensajería (M05), pedidos (M07), pagos (M08, M15), SMS o sincronización (M14), seguimiento en tiempo real (M16) o perecederos (M17) | Un ADR por pieza antes de instalarla | Planificación del sprint |
| Aprobación | Pull Request con al menos una aprobación (SPEC §7) y revisión de otro integrante (SCRUM-32) | Estado «Aceptada» | GitHub |

```bash
# 0 coincidencias = la clasificación de §5.1 sigue siendo cierta para estas 8 piezas
grep -nE '"(nestjs-zod|@nestjs/swagger|nestjs-pino|@sentry/[^"]+|@nestjs/event-emitter|pg-boss|@nestjs/schedule|@nestjs/websockets)"' apps/api/package.json

# Fronteras entre módulos: debe seguir en 0 violaciones
npm run arch:check -w @agroconnect/api
```

### 7.2 Al aceptar esta enmienda

- [ ] Cambiar el estado de este ADR a «Aceptada» con la fecha de aprobación.
- [ ] Actualizar la cabecera de ADR-009: «Aceptada, enmendada en parte por ADR-031».
- [ ] Actualizar el estado de la fila ADR-031 y agregar la nota en la fila de ADR-009 de `docs/adr/README.md`.
- [ ] Enlazar el ADR en el índice de ADRs de Obsidian (lo pide `docs/adr/README.md`).
- [ ] Corregir los 4 documentos de §5.7 o abrir una tarea por cada uno.
- [ ] Abrir en Jira las tareas de ADR-032 (fachada) y §5.4 (monitoreo de errores y correlationId).

### 7.3 Evidencia y enlaces

- **Jira:** [SCRUM-32](https://agroconnect.atlassian.net/browse/SCRUM-32) (Sprint 13, AC-S13-12).
- **Pull Request:** pendiente. Se abrirá tras la revisión del equipo.
- **Verificación del 2026-12-03 (commit `c3d7538`):**
  - `find apps/api/src/modules -name index.ts`: sin resultados.
  - `npm run arch:check -w @agroconnect/api`: «no dependency violations found (130 modules, 425 dependencies cruised)».
  - `depcruise` con la regla `module-public-api-only` en un archivo temporal fuera del repositorio: «13 dependency violations (13 errors, 0 warnings)».
  - `git grep -nE "USER_REPOSITORY|TOKEN_SERVICE" HEAD -- apps/api/src`, sin contar `modules/identity/`: sin resultados.
  - Primer comando de §7.1 sobre `apps/api/package.json`: sin coincidencias.
  - Diagrama de §5.5 renderizado con mermaid-cli 12.2.0, sin errores de sintaxis.
- **Código verificado:** `apps/api/package.json`, `apps/api/.dependency-cruiser.js`, `apps/api/src/app.module.ts`, `apps/api/src/main.ts`, `apps/api/src/modules/identity/presentation/identity.module.ts`, `apps/api/src/modules/identity/presentation/guards/SessionAuthGuard.ts`, `apps/api/src/shared/` (`http`, `logger`, `errors`), `packages/contracts/scripts/check-drift.ts`, `.github/workflows/ci.yml`.
- **Trazabilidad:** `docs/matriz_trazabilidad_completa.md` (RF, CU y HU). Pendiente: asociar los RNF de mantenibilidad, observabilidad y seguridad, que esa matriz no incluye.
- **ADR relacionados:** [ADR-008](0008-monolito-modular.md), [ADR-009](0009-stack-backend-nestjs.md), [ADR-010](0010-estrategia-de-sesion.md), [ADR-011](0011-politica-poliglota.md), [ADR-014](0014-servicio-agro-intelligence-python.md), [ADR-015](0015-monorepo-contract-first.md), [ADR-016](0016-pendientes-post-cutover.md), [ADR-025](0025-tipos-openapi-sin-cliente-runtime.md), [ADR-029](0029-ruta-b-modelo-comercial-completo.md), [ADR-030](0030-fuente-unica-sincronizacion-y-ambiente-objetivo.md).
