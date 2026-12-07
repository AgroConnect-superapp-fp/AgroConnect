# ADR-033 — Convergencia de los esquemas de datos y contrato único de roles de base de datos

- **Estado:** Propuesta (pendiente de aprobación del equipo)
- **Fecha:** 2026-12-05
- **Decisores:** Equipo AgroConnect (aprobación pendiente por Pull Request; dos revisiones, porque cambia el control de acceso a los datos)
- **Relacionado:** [ADR-008](0008-monolito-modular.md), [ADR-009](0009-stack-backend-nestjs.md), [ADR-022](0022-marketplace-vitrina.md), [ADR-026](0026-alcance-datos-mvp-vs-modelo-objetivo.md) (sustituida), [ADR-027](0027-control-acceso-datos-rls-mvp.md), [ADR-028](0028-rpo-rto-respaldo-restauracion.md), [ADR-029](0029-ruta-b-modelo-comercial-completo.md), [ADR-030](0030-fuente-unica-sincronizacion-y-ambiente-objetivo.md), ADR-031 (propuesta en el PR #127, §5.3 «Prisma multi-schema»); revisión de datos del 2026-12-05 (hallazgos E1, E2 y E3); Jira SCRUM-23
- **Convención de citas:** `archivo:línea` sobre el commit `c3d7538` de `develop`. `001` a `006` son los archivos `database/commercial/actualizaciones/NNN_*.sql`. Las actualizaciones `002` a `006` y las pruebas de `database/commercial/pruebas/` son nuevas en esta rama y se citan por nombre. Las verificaciones sobre PostgreSQL 16.4 se hicieron el 2026-12-06 y se listan en §10.

## 1. Resumen

AgroConnect tiene dos modelos de datos sin conexión. El de Prisma lo usa la API: 11 modelos, con `users` identificado por UUID. El comercial, en `database/commercial`, tiene 24 tablas del modelo más `sync_events` y `esquema_version`, con claves BIGINT, seguridad por fila (RLS), pedidos, stock, envíos y pagos, y la API no lo toca. Cada uno define a su manera el usuario, el rol y el estado. El rol de base de datos de la API se define de tres formas distintas, y el RLS no obliga al dueño de las tablas.

Se propone converger en Prisma y en `users` (opción B de §4), con ocho pasos (§5.1) y un contrato de roles (§5.2). Cada paso tiene un criterio de salida que se mide con una consulta o un comando (§8). Del paso 6 (triggers de precio y de estados) ya está hecho lo que corresponde al esquema comercial: las actualizaciones `002` a `006`, con pruebas que fallan sin ellas y pasan con ellas. Los otros siete pasos son diseño y esta rama no cambia código para ellos.

## 2. Contexto y problema

### 2.1 Dos modelos de datos sin puente

| Aspecto | Prisma (API en producción) | Comercial (`database/commercial`) |
|---|---|---|
| Identidad | `users.id` UUID (`apps/api/prisma/schema.prisma:48`; tabla `users` en `:72`) | `usuarios.id_usuario` BIGSERIAL (`schema.sql:46`) |
| Referencias al usuario | Perfiles, tokens y productos apuntan a `users.id` UUID (`schema.prisma:83,98,114,130,185`) | 10 FK BIGINT a `usuarios` (`schema.sql:74,115,134,176,209,240,241,255,271,283`) y `sync_events.id_usuario` BIGINT sin FK (`001:194`) |
| Roles | 5 en minúscula: `administrador`, `comprador_b2b`, `comprador_b2c`, `productor`, `transportista` (`apps/api/prisma/seed.ts:100-106`; `apps/api/prisma/migrations/20260928041427_init_auth/migration.sql:114-119`) | 6 con mayúscula y espacios: «Administrador», «Productor», «Comprador B2C», «Comprador B2B», «Operador Logístico», «Soporte» (`schema.sql:408-414`) |
| Enums | `UserStatus` en mayúscula (`schema.prisma:11-15`); los otros cinco en minúscula (`:17-26`, `:28-35`, `:138-149`, `:151-159`, `:161-167`) | 6 enums en minúscula (`schema.sql:26-31`), entre ellos `estado_usuario_enum` |
| Sesiones | `refresh_tokens` con familia y rotación (`schema.prisma:119-136`) | `sesiones` con un token por fila (`schema.sql:72-81`) |
| Parcelas | `plots` con PostGIS (`schema.prisma:199-220`) | Ninguna: `git grep -i "parcela\|plots" -- database/commercial` da 0 coincidencias |
| Precio y stock | `Product` no tiene precio ni cantidad (`schema.prisma:169-197`; `ADR-022:19-23`) | `publicaciones.precio` y `cantidad_disponible` (`schema.sql:117-118`), más pedidos, inventario, envíos, lotes y pagos |
| Seguridad por fila | 0 usos en la API: ninguna coincidencia de `set_config`, `app.current_user_id`, `rls_current_user` ni `ROW LEVEL SECURITY` en `apps/api/src` y `apps/api/prisma` | 11 tablas con RLS y 25 políticas; `rls_current_user()` devuelve BIGINT (`security-rls-fix.sql:2-8`) |
| Schema | `DATABASE_SCHEMA=agroconnect` (`render.yaml:28-29`) | `public` fijo: las 12 funciones `SECURITY DEFINER` declaran `search_path = public, pg_temp` (`security-rls-fix.sql:15,29,43,106` y `001:37-41,77,116,155`) |
| Consentimiento | Un booleano, `acepta_tratamiento_datos` (`schema.prisma:56`) | Booleano con fecha y versión de la política (`schema.sql:56-59`) |
| Herramienta | Prisma Migrate: 13 migraciones y 11 modelos | Scripts SQL y `actualizaciones/NNN` con la tabla `esquema_version` |

Qué significa esto:

- Ninguna tabla comercial puede apuntar a `users`: la base que usa la API no tiene tablas de pedidos, y en la comercial el comprador es un `usuarios` que la API no conoce.
- ADR-029 decidió implementar el modelo comercial completo (`ADR-029:10`) y ADR-030 fijó su ambiente en Docker (`ADR-030:23`), pero ninguno dice cómo se conecta con la identidad ni con el historial de migraciones.
- ADR-031 §5.3 difiere «Prisma multi-schema» hasta que «se define el esquema de producción en Docker» o «se integran a la API las tablas del modelo comercial», lo que ocurra primero, y pide decidir si los schemas se crean desde el inicio «para no migrar dos veces». Este ADR toma esa decisión (§5).
- `docs/plan-migracion-supabase-docker-2026-11-27.md:341` prohíbe cambiar `database/commercial` hacia producción sin una migración aprobada. Esta propuesta es esa aprobación, si el equipo la acepta.
- `ADR-022:23` exige un ADR nuevo antes de agregar precio o stock al marketplace. Ese ADR corresponde al módulo de pedidos; este solo fija el marco.

### 2.2 El rol de la API se define tres veces y el RLS no obliga al dueño

Tres documentos usan el nombre `agroconnect_app` para cosas distintas:

| Fuente | `agroconnect_app` es | Dueño de la base y del schema | Privilegios por defecto |
|---|---|---|---|
| `docs/runbook-despliegue-postgres.md:17-21` | Rol con LOGIN y dueño | `agroconnect_app` | Ninguno |
| `docs/plan-migracion-supabase-docker-2026-11-27.md:156-176` | Rol con LOGIN que no es dueño | `agroconnect_migrator` | `ALTER DEFAULT PRIVILEGES IN SCHEMA agroconnect GRANT … TO agroconnect_app`, sin `FOR ROLE` |
| `database/commercial/security.sql:4-9` y `docs/evidencias/2026-11-30/verificar-cierre.sh:341` | Rol de grupo sin LOGIN; la cuenta de la API es `agroconnect_api`, miembro del grupo | Quien instala los scripts | `GRANT … ON ALL SEQUENCES IN SCHEMA public` solo cubre lo que existe al aplicarlo (`security.sql:84`) |

Además, las 11 tablas con RLS lo tienen activado y ninguna lo tiene forzado: `ENABLE ROW LEVEL SECURITY` en `security.sql:14-19,155-156`, `security-finance.sql:5-6` y `001:55,164,199`, y `git grep "FORCE ROW"` da 0 coincidencias fuera de los ADR. Si la API se conectara con el rol del runbook (dueño), no le aplicaría ninguna política.

El dueño de las tablas también puede desactivar cualquier freno que viva en un disparador (`ALTER TABLE … DISABLE TRIGGER`). Es el caso del que frena `TRUNCATE` sobre `audit_events` (`audit_events_no_truncate`, migración `20261206150000_block_audit_events_truncate`, commit `befaf6b` de la rama `fix/api-parcelas-cercanas`, que no está en `origin/develop`): el dueño puede apagarlo, y como el RLS sin `FORCE` no le aplica, tampoco lo acotan las políticas. Lo mismo vale para los disparadores de pedidos de las actualizaciones `002` a `006`, y por eso las cargas de historial los apagan de forma deliberada (`database/commercial/README.md`). Lo cierra el contrato de §5.2: el dueño es un rol sin LOGIN que solo asume el migrador, la API se conecta con `agroconnect_api` (no es dueña, no hace DDL y no recibe `TRUNCATE`, que el anexo A.1 no concede) y `FORCE` somete también al dueño a las políticas.

Se probó en PostgreSQL 16.4, con conexiones reales de cada rol, qué ocurre con las piezas del contrato (detalle en §10):

| # | Pregunta | Resultado |
|---|---|---|
| 1 | ¿El dueño de una tabla evita el RLS sin `FORCE`? | Sí: ve 3 de 3 filas. Con `FORCE` ve 0. |
| 2 | Con `FORCE`, ¿las funciones `SECURITY DEFINER` del dueño siguen viendo todo? | No: cuentan 0 de 3 filas. Con un dueño `BYPASSRLS` cuentan 3 de 3. |
| 3 | En el esquema comercial real con `FORCE`, ¿qué pasa con los disparadores de precio, estados y stock? | Se rompen: de 128 comprobaciones de las pruebas `002` a `004`, 7 pasan. Con las funciones en un rol `BYPASSRLS` pasan las 128, y también con un rol sin `BYPASSRLS` más una política permisiva por tabla. |
| 4 | ¿`ALTER DEFAULT PRIVILEGES` sin `FOR ROLE` cubre lo que crea otro rol? | No: la aplicación no puede leer la tabla que creó el dueño. Con `FOR ROLE` sí. |
| 5 | ¿`ALTER ROLE migrador SET role = dueño` deja los objetos nuevos a nombre del dueño? | Sí, comprobado con una conexión real del migrador. |
| 6 | ¿El `search_path` de un rol de grupo lo hereda su rol de login? | No: la conexión de la API queda con `"$user", public`. |
| 7 | ¿`pg_dump` funciona con RLS forzado? | Con un rol de respaldo sin `BYPASSRLS` falla con un error explícito. Con `BYPASSRLS` vuelca las filas. |
| 8 | ¿Un rol con `CREATEROLE` puede crear un rol `BYPASSRLS`? | No: «Only roles with the BYPASSRLS attribute may create roles with the BYPASSRLS attribute». |
| 9 | ¿Puede un migrador sin superusuario ejecutar `CREATE EXTENSION postgis`? | No. Si la extensión ya existe, `IF NOT EXISTS` pasa. La migración inicial la crea en `20260928041427_init_auth/migration.sql:2`. |
| 10 | ¿`set_config(…, false)` se filtra a la siguiente transacción de la misma conexión? | Sí. Con `true` no. Las pruebas de la verificación del 2026-11-30 usan `false` (`docs/evidencias/2026-11-30/pruebas-postgres.sql:98,112,118,128`). |
| 11 | ¿`CREATE SCHEMA IF NOT EXISTS` sobre un schema que ya existe exige `CREATE` sobre la base? | Sí: un rol sin ese privilegio recibe «permission denied for database», exista o no el schema. |

### 2.3 Reglas de pedidos: lo corregido y lo que falta

La revisión del 2026-12-05 marcó tres huecos (a a c) en las reglas del esquema comercial, y la revisión independiente de la rama agregó dos más (d y e). Se reprodujeron con el rol real de la aplicación y se corrigieron en esta rama:

| Hueco (hallazgo E3) | Reproducción con `agroconnect_app` | Corrección | Prueba: sin ella → con ella |
|---|---|---|---|
| (a) Nada fija `precio_unitario` desde la publicación (`schema.sql:196`) | El comprador guarda una línea con precio 1 o -5000; el total del pedido queda en 3 o -10.000 | `002_precio_unitario_desde_publicacion.sql` | 2 OK, 18 FALLA, 1 ERROR → 20 OK |
| (b) Cualquier escritura pone cualquier estado (`001:273-276`) | El comprador lleva su pedido de «pendiente» a «entregado» o reabre uno cancelado; `apply_entity_sync` revive una publicación eliminada | `003_maquina_de_estados.sql` | 29 OK, 36 FALLA, 10 ERROR → 75 OK |
| (c) La guarda anti doble liberación exige `id_inventario IS NULL` (`integrity.sql:39-42`), y esa columna es NOT NULL (`schema.sql:160`) | Cancelar, reabrir y cancelar un pedido de 7 sobre un saldo de 10 deja el saldo en 17 y luego en 24 | `004_liberacion_idempotente_de_stock.sql` | 19 OK, 8 FALLA, 6 ERROR → 33 OK |
| (d) Revisión independiente de la rama: el comprador borra pedidos, escribe `pedidos.total` y agrega líneas a pedidos que no están pendientes (R1, R4 y R5, abajo) | Borrar un pedido entregado de 4 unidades devuelve el saldo de 6 a 10; una línea nueva en un pedido cancelado baja el saldo de 10 a 7 y nadie la libera, y en uno entregado el total pasa de 18.000 a 54.000; `UPDATE pedidos SET total = 1` se acepta | `005_escritura_acotada_de_pedidos.sql` | 49 OK, 28 FALLA, 1 ERROR → 78 OK |
| (e) `apply_entity_sync` con un pedido sin líneas que pasa a aceptado: la excepción de `tg_validar_pedido_con_items` (`integrity.sql:56-65`) salta dentro de la función | 0 eventos guardados y la misma excepción en cada reintento del cliente | `006_sincronizacion_de_pedidos_sin_lineas.sql` | 12 OK, 5 FALLA, 3 ERROR → 20 OK |

Las pruebas viven en `database/commercial/pruebas/` y `ejecutar.sh` las corre sobre una base nueva; una prueba solo cuenta si imprime al menos una línea `OK`.

**«148 líneas» y «71 históricas» son la misma suite.** `datos-prueba.sql` y `pruebas-postgres.sql` (verificación del 2026-11-30) imprimen 148 líneas: 71 empiezan por `OK` (las comprobaciones, las que cuenta §4) y las otras 77 son encabezados, renglones en blanco y líneas informativas (9, 9, 43 y 16). Con la actualización `001` sola y con las seis la suite da 71 `OK`, 0 `FALLA` y 0 `ERROR`, y las 148 líneas son idénticas salvo una: la de H08 «línea repetida». Sigue en `OK`, pero desde la `005` la rechaza la regla del estado del pedido (PED-0001 está aceptado) y no la restricción de unicidad; la prueba `005` comprueba la restricción por separado.

Quedan seis puntos, todos verificados con `agroconnect_app` y tratados en el paso 6. R1 a R3 se verificaron sobre el esquema con `002` a `004`; R4 y R5 son las dos rutas sin guardar que reportó la revisión de seguridad de la rama; R6 salió al reproducir (e). La `005` cierra R1, R4 y R5 para el rol de la aplicación:

- **R1. Cerrado por la `005`.** El comprador podía escribir `pedidos.total` directamente (`UPDATE pedidos SET total = 0`): la política `comprador_pedidos` es `FOR ALL` (`security-rls-fix.sql:72-74`) y el total derivado (`ADR-030:16`) no estaba protegido contra escritura directa. Ahora el rol solo tiene `UPDATE (estado, direccion_entrega)`.
- **R2. Abierto.** La máquina de estados valida la secuencia y no quién la ejecuta. El comprador recorre solo `pendiente → aceptado → enviado → entregado`.
- **R3. Abierto.** El comprador puede pedir una publicación pausada: la línea se acepta y el saldo baja.
- **R4. Cerrado por la `005` para el rol de la aplicación; abierto para el dueño y la administración.** El comprador borraba un pedido entregado: `comprador_pedidos` es `FOR ALL`, el rol tenía `DELETE` y el `ON DELETE CASCADE` hacia `detalle_pedido` dispara `tg_liberar_stock_detalle` (`integrity.sql:8-23`), que devuelve el stock de las líneas. La máquina de estados solo cubre `INSERT OR UPDATE OF estado` y solo lo frenaban los pagos o los envíos por clave foránea. Medido: saldo de 6 a 10 con un pedido entregado de 4 unidades. La `005` quita `DELETE` sobre `pedidos` al rol de la aplicación (no existe una política solo de `DELETE`: la `FOR ALL` la necesitan `SELECT`, `INSERT` y `UPDATE`, y sin el privilegio la orden se rechaza antes de evaluarla). El dueño de las tablas y `agroconnect_admin` conservan `DELETE`, y su cascada sigue devolviendo el stock de un pedido que ya no está pendiente: es mantenimiento deliberado y lo acota el contrato de §5.2, no esta actualización.
- **R5. Cerrado por la `005`, salvo para quien apague el disparador.** El comprador agregaba líneas a pedidos que no estaban pendientes: `comprador_detalle_insertar` (`001:44-46`) solo comprueba que el pedido sea suyo. En un pedido cancelado la línea reservaba stock que nadie liberaba (saldo de 10 a 7, línea con `stock_liberado = FALSE`); en uno entregado el total pasó de 18.000 a 54.000. La `005` agrega `tg_exigir_pedido_pendiente`: insertar, cambiar o quitar líneas exige pedido pendiente; borrar una línea ya liberada no mueve stock y se permite, y `stock_liberado` queda fuera porque lo marca la cancelación. El disparador bloquea la fila del pedido (`FOR NO KEY UPDATE`) y con dos sesiones se comprobó que hace falta: con el bloqueo la cancelación esperó 2,1 s a la inserción y el saldo quedó en 100 con 0 líneas sin liberar; sin él la línea llegó a un pedido ya cancelado y el saldo quedó en 95.
- **R6. Abierto.** Cuando el `UPDATE` de `apply_entity_sync` viola cualquier restricción, la excepción deshace también el evento y el cliente reintenta sin fin. La `006` cierra el caso de un pedido sin líneas; queda el resto, por ejemplo `{"precio": -5}` sobre una publicación (`publicaciones_precio_check`, SQLSTATE 23514), reproducido con `agroconnect_app`.

## 3. Drivers de decisión

| Prioridad | Atributo | Por qué pesa |
|---|---|---|
| 1 | Integridad y seguridad de los datos | Precio, estado e identidad no deben decidirlos el cliente ni el dueño de las tablas. |
| 2 | Una fuente de verdad verificable | Un esquema, un historial de migraciones y un diccionario que no se escribe a mano. |
| 3 | Costo de cambio y riesgo para lo que funciona | 11 modelos y 13 migraciones en producción; contratos con UUID (`packages/contracts/src/plotSchemas.ts:183,187`, `adminUserSchemas.ts:23`). |
| 4 | Capacidad del equipo | Cuatro personas (`ADR-008:14`): una herramienta de migración y no dos. |
| 5 | Portabilidad | Docker propio hoy (`ADR-030:23`); un PostgreSQL gestionado puede no dar superusuario (§2.2, filas 8 y 9). |
| 6 | Capacidad de prueba | Cada regla de datos con una prueba que falle sin ella. |

## 4. Opciones consideradas

### Opción A. Dos esquemas y una tabla de equivalencias entre `usuarios` y `users`

**A favor**

- No toca la API ni el SQL comercial.
- Permite probar el modelo comercial antes de decidir nada más.

**En contra**

- La misma persona tiene dos identidades, dos estados y dos registros de consentimiento, y cada política RLS y cada consulta entre ambos modelos pasa por la tabla puente.
- `rls_current_user()` seguiría devolviendo BIGINT mientras la API autentica con UUID: habría que traducir en cada petición.
- Dos historiales de migración sin orden común. El defecto que motivó este ADR queda igual, con un adaptador encima.

### Opción B. Prisma como única herramienta y `users` como única identidad (elegida)

**A favor**

- Una identidad: las tablas comerciales apuntan a `users(id)` con una FK real.
- Un historial de migraciones y una sola herramienta (`ADR-009`), con el CI que ya existe.
- Lo ya construido sobre el SQL comercial (actualizaciones `001` a `006`, 226 comprobaciones nuevas y 71 históricas, las líneas `OK` de las 148 que imprime esa suite; §2.3) se traslada a las migraciones de cada módulo con cambios de tipo y de schema, y con sus pruebas.
- No hay datos que convertir: ADR-026 registró 0 tablas de pedidos, stock o envíos en el MVP (`ADR-026:20`).

**En contra**

- Es el paso más grande: 26 tablas, 16 funciones `SECURITY DEFINER` (12 antes de las actualizaciones `002` a `006`) con `search_path = public` fijo y 25 políticas pasan a migraciones escritas a mano.
- Prisma no representa funciones, disparadores ni políticas: la corrección de esas piezas depende de pruebas SQL y no del compilador.
- Durante la transición conviven `database/commercial` y las migraciones.

### Opción C. El esquema comercial como base común (`usuarios` BIGINT) e introspección de Prisma

**A favor**

- El SQL comercial no cambia y ya tiene pruebas.

**En contra**

- Cambia la identidad de producción: 11 modelos, 13 migraciones y los contratos con `z.uuid()`.
- El SQL comercial seguiría fuera del historial de Prisma, así que no se gana una sola herramienta.

### Opción D. Un schema por módulo desde el inicio (`identity`, `ordering`, …)

**A favor**

- Cumple `ADR-008:24` al pie de la letra y hace visibles las fronteras en la base de datos.
- `@@schema` de Prisma es estable desde Prisma ORM 6.13 (documentación de Prisma, consultada el 2026-12-06).

**En contra**

- Obliga a mover las 11 tablas actuales y a calificar las 6 sentencias SQL propias del repositorio de parcelas (`PrismaPlotRepository.ts:96,113,130,150,181,203`) antes de tener el primer pedido.
- Las FK y las políticas cruzan schemas, y el `search_path` por rol se complica.
- Elegir B no la cierra: `ALTER TABLE … SET SCHEMA` es un cambio de metadatos y no reescribe datos (conserva el identificador y el archivo de la tabla; verificado). Por eso mover tablas de schema después no obliga a migrar los datos dos veces, que es lo que pregunta ADR-031 §5.3. Sí habría que recalificar las funciones y las políticas que nombran el schema.

## 5. Decisión

**Se elige la opción B.** Todo lo comercial pasa al schema `agroconnect` con migraciones de Prisma escritas a mano, por módulo y con pedidos primero. `users.id` (UUID) es la única identidad. Los roles de base de datos siguen un contrato único con `FORCE ROW LEVEL SECURITY`. La opción D queda diferida: se retoma cuando un módulo necesite permisos o despliegue propios. ADR-031 §5.3 difiere el multi-schema con otro disparador (integrar las tablas comerciales a la API), que este ADR cumple.

### 5.1 Los ocho pasos

Esfuerzo, como estimación del autor y no como compromiso: S menos de media jornada, M hasta dos días, L más.

| # | Paso | Depende de | Esfuerzo |
|---|---|---|---|
| 1 | Identidad UUID única: el comercial referencia `users` | 2 (se hace en la migración de pedidos) | M |
| 2 | Una base, un schema `agroconnect` y una herramienta: el SQL comercial pasa a migraciones Prisma por módulo | 3, 4 y un ADR del módulo de pedidos | L |
| 3 | Contrato único de roles con `FORCE ROW LEVEL SECURITY` | Ninguno | M |
| 4 | `search_path` por rol y una prueba de CI con `schema=agroconnect` | 3 | M |
| 5 | `rls_current_user()` a UUID, con `SET LOCAL` dentro de `$transaction` | 1 | M |
| 6 | Triggers de precio y de estados antes de exponer pedidos | Lo hecho no depende de ningún paso. R2 con 5; R3 y R6 sin dependencias; R4 para el dueño y la administración con 3 | M (lo que falta) |
| 7 | Validadores de MongoDB a UUID, cuando cierre SCRUM-23 | 1 | S |
| 8 | Diccionario de datos generado desde Prisma | Ninguno | M |

Orden recomendado: 3 y 4 primero, porque no tocan datos y destraban el CI. Después 1, 2, 5 y 6 en la migración del módulo de pedidos. El 8 puede empezar de inmediato con los conteos de hoy. El 7 espera a SCRUM-23.

**Paso 1. Identidad única.** El módulo comercial no crea `usuarios`, `roles` ni `sesiones`. Los cubren `users`, `roles` (`schema.prisma:37-45`) y `refresh_tokens` (`:119-136`). Las 10 FK de `schema.sql` y `sync_events.id_usuario` (`001:194`) pasan a UUID con FK a `users(id)`. Roles: «Operador Logístico» equivale a `transportista`, y los otros cuatro equivalen por nombre. «Soporte» no tiene equivalente: `schema.sql:405,414` lo define como sub-rol del administrador y ninguna política comercial lo nombra, así que su destino es una decisión de producto. `estado_usuario_enum` desaparece con `usuarios`; no se renombra ningún otro enum, porque la minúscula comercial coincide con 5 de los 6 enums de Prisma. Queda por decidir dónde guardar la fecha y la versión de la política de consentimiento (`schema.sql:57-58`), que `users` no tiene. Se descarta cambiar `users` a BIGINT por lo que cuesta (opción C).

**Paso 2. Una base, un schema, una herramienta.** Base `agroconnect` y schema `agroconnect`, como ya describen el runbook (`:18,21`), el plan (`:163-166`) y `render.yaml:28-29`. Prisma Migrate es la única herramienta. Cada migración de módulo:

- se escribe a mano (Prisma no genera funciones, disparadores, políticas ni los índices GiST de `Unsupported`; la regla vigente es no dejar que `migrate dev` la genere);
- declara en `schema.prisma` solo las tablas que usa el cliente;
- recrea las funciones con `search_path = agroconnect, pg_temp` (hoy fijan `public`);
- documenta con `COMMENT ON` sus tablas, funciones, disparadores y políticas, para el paso 8.

El orden por módulo empieza con pedidos (M07). Pedidos ya tiene las reglas de precio, estados, stock y escritura, el protocolo de sincronización y 297 comprobaciones SQL (226 nuevas y 71 históricas). ADR-031 §5.3 nombra además inventario (M04) y logística (M06). `database/commercial/` queda como diseño de referencia, con un aviso por módulo ya migrado. Las pruebas de `database/commercial/pruebas/` pasan a ser las de la migración de pedidos.

**Paso 3. Contrato único de roles.** Ver §5.2.

**Paso 4. `search_path` por rol y prueba de CI.** La API no fija `search_path`: `PrismaPg` recibe `schema` (`apps/api/src/prisma/prisma.service.ts:27-29`) y el adaptador solo lo informa como `schemaName` (`@prisma/adapter-pg` 7.10.1, `dist/index.js:782`). El SQL propio no califica las tablas (`PrismaPlotRepository.ts:96,113,130,150,181,203`). El seed sí fija `search_path` en su conexión (`apps/api/prisma/seed.ts:432-437`) porque `pg` no entiende `?schema=`. El CI solo prueba `schema=public` (`.github/workflows/ci.yml:22`) y la sonda de disponibilidad ejecuta `SELECT 1` (`apps/api/src/health/health.controller.ts:35`), que no toca ninguna tabla. Se decide: `ALTER ROLE … IN DATABASE … SET search_path = agroconnect, public` en cada rol de login (no se hereda del grupo); un trabajo de CI con la base creada con los roles de §5.2 y `schema=agroconnect`, que corra la misma suite; y una sonda que lea una tabla real con la cuenta de la API. `public` queda en la ruta porque PostGIS se instala ahí.

**Paso 5. `rls_current_user()` a UUID.** Hoy devuelve BIGINT (`security-rls-fix.sql:2-8`). Pasa a UUID y a NULL cuando el valor no es un UUID: la política no ve filas en lugar de fallar con un error de conversión. La API fija la identidad con `set_config('app.current_user_id', $1, true)` como primera sentencia de una `$transaction` y corre las consultas del caso de uso dentro de esa misma transacción; la documentación de Prisma muestra el mismo patrón. Se prohíbe `set_config(…, false)`, que se filtra entre peticiones de una conexión del pool (§2.2, fila 10). El código va en `infrastructure/repositories`, la única capa donde la regla `arch:check` permite el cliente Prisma. La API ya usa `$transaction` (`PrismaUserRepository.ts:93,245,367,497,549`).

**Paso 6. Triggers de precio y de estados antes de exponer pedidos.** Hecho en esta rama (§2.3): el servidor fija el precio, solo existen las transiciones de la máquina de estados, la liberación de stock es idempotente, el comprador ya no borra pedidos ni escribe el total y las líneas solo cambian con el pedido pendiente (`005`), y la sincronización responde con un código, sin perder el evento, cuando un pedido sin líneas intenta pasar a aceptado (`006`). La migración de pedidos lleva ese SQL tal cual (`ADR-027:23` ya exige RLS y pruebas por fila antes de exponer el módulo). Quedan estos cierres, con su propuesta (R1, R4 para el rol de la aplicación y R5 ya los cerró la `005`):

- **R1, `pedidos.total`.** Hecho en la `005`: se quitó `UPDATE` general al rol de la aplicación y se concedió solo `UPDATE (estado, direccion_entrega)`. Sobre el esquema final, cambiar la dirección funciona (el disparador de versión sigue actualizando `sync_version`), `apply_entity_sync` cancela un pedido y el disparador devuelve el stock, y `UPDATE pedidos SET total = 0` falla con «permission denied for table pedidos».
- **R2, quién ejecuta cada transición.** La secuencia de la máquina ya está; falta el actor. Las transiciones pasan por una función `SECURITY DEFINER` que compare el usuario de la sesión con el comprador, el productor o el transportista del pedido. Qué actor puede cada transición es una decisión de producto, que este ADR no toma.
- **R3, publicación pausada.** Rechazar líneas sobre publicaciones que no estén `activo` en `fn_validar_stock_pedido`. Cambia una función existente y exige su propia prueba.
- **R4, borrar pedidos.** Hecho para el rol de la aplicación en la `005`. Para el dueño y la administración, el contrato de §5.2 deja el borrado de pedidos que ya no están pendientes en manos de quien migra o mantiene; si el equipo quiere que ni ellos devuelvan stock al borrar un pedido entregado, la propuesta es un disparador `BEFORE DELETE` sobre `pedidos` que lo rechace salvo estado `pendiente` o `cancelado`, con las cargas de historial apagándolo como los demás.
- **R5, líneas en pedidos no pendientes.** Hecho en la `005`. Bajo `FORCE` el disparador debe correr con el rol de funciones (§5.2, regla 2): con un dueño sin `BYPASSRLS` no ve el pedido. Se probó con un rol temporal: `INSERT` y `UPDATE` de líneas se rechazan (la guarda falla cerrada, con el código de la clave foránea) y un `DELETE` directo de una línea pasaría, porque una fila ausente no se distingue de la cascada de borrar el pedido. La suite `005` corriendo con `FORCE` en CI es la comprobación.
- **R6, violaciones de restricción en `apply_entity_sync`.** Rodear el `UPDATE` con un bloque `EXCEPTION` que capture la clase 23 (restricciones de integridad), marque el evento con `status = 'error'` y responda un código. Cambia una función existente y exige su propia prueba.

**Paso 7. MongoDB.** Los validadores aceptan `id_usuario` como `long` o `int` (`database/commercial/mongo-init.js:35,166`) y el conciliador escribe `NumberLong` con `COALESCE(id_usuario, 0)` (`reconciliar-sync.sh:38,64`). SCRUM-23 está «En revisión» (consultado el 2026-12-06) y decide si MongoDB se usa. Si no se usa, este paso se cancela. Si se usa: `id_usuario` pasa a texto con patrón UUID, los eventos sin usuario llevan `null` en vez de `0`, y se hace antes de que haya datos reales en MongoDB. `id_entidad` sigue como `long` mientras las claves de las entidades comerciales sigan en BIGINT.

**Paso 8. Diccionario generado.** El anexo v3.1 del manual dice 12 migraciones y 10 modelos (`docs/notion/PT-MCBD-01-anexo-v3.1.md:74,114`); el repositorio tiene 13 y 11. `docs/matriz-ambientes-datos.md:47` repite 12. Un script lee `schema.prisma` (modelos, campos, tipos y relaciones) y el catálogo de una base migrada (`information_schema` y `COMMENT ON`, para funciones, disparadores y políticas) y escribe `docs/diccionario-datos.md`. El CI corre el script con `--check` y falla si el archivo está desactualizado, igual que `check:drift` con el OpenAPI. Las cifras se generan y no se escriben a mano. Los conteos del anexo se corrigen antes de firmar PT-MCBD-01 v3.1.

### 5.2 Contrato de roles de base de datos

| Rol | Papel | Atributos | Hace | No hace |
|---|---|---|---|---|
| `agroconnect_owner` | Dueño | Sin LOGIN, sin superusuario | Es dueño del schema, las tablas y las secuencias | Nadie se conecta con él |
| `agroconnect_migrator` | Migrador | LOGIN; miembro de `owner` y `definer`; `SET role = agroconnect_owner` | Ejecuta `prisma migrate deploy`; lo que crea queda a nombre del dueño | No es dueño de la base ni crea extensiones |
| `agroconnect_app` y `agroconnect_api` | Aplicación | `app` sin LOGIN (destino de `GRANT` y de `CREATE POLICY … TO`); `api` con LOGIN, miembro de `app` | La API se conecta con `api` y lee y escribe datos | No es dueño, no hace DDL, no es superusuario ni `BYPASSRLS` |
| `agroconnect_definer` | Funciones | Sin LOGIN, `BYPASSRLS` | Es dueño de las funciones `SECURITY DEFINER`; es el único código que salta el RLS | Nadie se conecta con él |
| `agroconnect_backup` | Respaldo | LOGIN, `BYPASSRLS`, solo lectura | Corre `pg_dump` | No escribe |

Reglas del contrato, cada una verificada en §2.2:

1. **`FORCE` en toda tabla con RLS**, en la misma migración que el `ENABLE`. Sin él el dueño evita las políticas.
2. **Las funciones `SECURITY DEFINER` se crean con `agroconnect_definer`** (`SET LOCAL ROLE` dentro de la migración). Si las crea el dueño, `FORCE` las deja sin ver filas. Si el servidor no permite `BYPASSRLS` (§2.2, fila 8), el rol de funciones va sin ese atributo y cada tabla agrega una política permisiva para él; también se probó.
3. **`ALTER DEFAULT PRIVILEGES FOR ROLE agroconnect_owner`**: sin `FOR ROLE` no cubren lo que crea el migrador. Las tablas sensibles (pagos, conciliaciones DIAN) revocan en su propia migración lo que no necesiten.
4. **Funciones sin `EXECUTE` para `PUBLIC`.** Cada migración concede `EXECUTE` a quien corresponda. Un olvido falla de forma visible («permission denied for function») en lugar de abrir la función a todos.
5. **`search_path` en cada rol de login**, no en el de grupo.
6. **El administrador crea las extensiones** y la base; el migrador no es superusuario (§2.2, fila 9).
7. **`REVOKE CONNECT … FROM PUBLIC`** y `GRANT CONNECT` solo a los roles de login del contrato.
8. **El rol de respaldo lleva `BYPASSRLS`**; sin él, `pg_dump` falla. ADR-028 exige que el respaldo se restaure.

Queda una comprobación pendiente. El anexo no concede `CREATE` sobre la base al migrador. No se comprobó si `prisma migrate deploy` 7.10 con `?schema=agroconnect` emite `CREATE SCHEMA IF NOT EXISTS`; si lo emite, PostgreSQL lo rechazaría (§2.2, fila 11) y el aprovisionamiento tendría que agregar `GRANT CREATE ON DATABASE agroconnect TO agroconnect_migrator`, que solo permite crear schemas. Esa comprobación es parte de la salida del paso 3.

El SQL de referencia, validado con conexiones reales de cada rol, está en el Anexo A.

### 5.3 Qué este ADR no decide

- **Qué es una publicación.** La tabla `publicaciones` (producto + precio + saldo, con triggers y sincronización) y el modelo `Product` de Prisma (oferta con cultivo, certificación y moderación, sin precio) se parecen. Si `detalle_pedido` apunta a `products(id)` o a una tabla de ofertas que referencia `products` lo decide el ADR del módulo de pedidos, que `ADR-022:23` ya exige. Es la decisión previa de la primera migración.
- **Tipo de las claves de las entidades comerciales.** Pedidos, publicaciones y demás siguen en BIGINT en este ADR. Prisma los entrega como `BigInt`, que no se serializa a JSON; el módulo de pedidos decide entre texto en el contrato y UUID.
- **El rol de base `agroconnect_admin`** (`security.sql:7`, usado por 11 políticas `admin_*`): sigue como grupo sin LOGIN y la API no puede asumirlo. El ADR de RLS de pedidos decide si se reemplaza por una política sobre el rol de negocio del usuario.
- **El destino de «Soporte»**, la máquina de estados de envíos y de pagos (no se sincronizan y quedaron fuera de `003`) y el hosting de producción.

## 6. Consecuencias

### Positivas

- La pregunta «¿quién es el comprador de este pedido?» tiene respuesta en la base, con una FK a `users`.
- Un olvido de política deja de ser un acceso total: `FORCE` obliga también al dueño.
- Precio, estados, stock y escritura de pedidos tienen reglas en la base y 226 comprobaciones que fallan sin ellas, reutilizables como prueba de la migración.
- Las cifras de modelos, migraciones y tablas se generan y no se escriben a mano.

### Negativas

- El paso 2 es grande y toca todo lo comercial. Hasta que termine, `database/commercial` y las migraciones conviven.
- El contrato agrega dos roles con `BYPASSRLS` (funciones y respaldo). Crearlos exige superusuario, y la alternativa sin `BYPASSRLS` agrega una política por tabla.
- El equipo depende de pruebas SQL para lo que Prisma no ve: funciones, disparadores y políticas.
- Hasta que se acepte, el runbook (`:17-21`) y el plan (`:156-176`) siguen con definiciones de rol que se contradicen.

## 7. Riesgos

| Riesgo | Impacto | Mitigación |
|---|---|---|
| `FORCE` aplicado sin mover las funciones rompe precio, estados y stock (§2.2, fila 3) y hace que la guarda de líneas de la `005` no vea el pedido: rechaza las altas y los cambios de líneas y deja pasar el borrado directo | Alto | Funciones con `agroconnect_definer` y la suite `002` a `006` corriendo con `FORCE` en CI |
| El servidor de producción no permite `BYPASSRLS` | Medio | Alternativa con política permisiva por tabla, probada. Decidirlo antes de la migración de pedidos |
| `prisma migrate deploy` falla con el migrador sin `CREATE` sobre la base | Medio | Probar `migrate deploy` con el contrato del anexo antes de tocar producción; si emite `CREATE SCHEMA IF NOT EXISTS`, conceder `CREATE` sobre la base solo al migrador |
| El respaldo falla por RLS (§2.2, fila 7) | Alto | Rol `agroconnect_backup` con `BYPASSRLS` y simulacro de restauración según ADR-028 |
| La identidad de un usuario se filtra a otra petición por la conexión del pool | Alto | Solo `set_config(…, true)` dentro de `$transaction`; prueba con dos peticiones intercaladas |
| `prisma migrate dev` propone cambios sobre lo que Prisma no representa | Medio | Migraciones escritas a mano, `prisma migrate status` limpio en CI y regla de no usar `migrate dev` para generarlas |
| Funciones con `search_path = public` fijo en un schema `agroconnect` | Medio | Recrearlas con el schema nuevo en la migración; trabajo de CI con `schema=agroconnect` |
| Los huecos R2, R3 y R6 llegan a una API expuesta (R1, R4 y R5 los cerró la `005` para el rol de la aplicación) | Alto | Son condición de salida del paso 6, antes de exponer pedidos |
| El dueño de las tablas apaga un freno que vive en un disparador (el de `TRUNCATE` sobre `audit_events`, los de pedidos) o borra un pedido entregado, y el RLS sin `FORCE` no le aplica | Medio | Contrato de §5.2: dueño sin LOGIN, API sin DDL ni `TRUNCATE`, `FORCE` en toda tabla con RLS; las cargas que apagan disparadores quedan documentadas en `database/commercial/README.md` |
| SCRUM-23 descarta MongoDB | Bajo | El paso 7 se cancela; ninguna otra pieza depende de él |
| El PR #127 cambia la numeración o el texto de ADR-031 | Bajo | Este ADR cita ADR-031 como propuesta; se ajustan los enlaces al aceptar |

## 8. Criterios de salida

Los valores «hoy» se midieron sobre el esquema comercial con las actualizaciones `001` a `006` en PostgreSQL 16.4. Las consultas están en §9.

| Paso | Control | Hoy | Meta |
|---|---|---|---|
| 1 | C5. Columnas de identidad de usuario que no son `uuid` | 12 | 0 |
| 2 | `npx prisma migrate status` sobre una base nueva con `schema=agroconnect` | Sin migraciones comerciales | Limpio, con las migraciones del módulo |
| 2 | C4. Tablas con dueño distinto de `agroconnect_owner` | 26 | 0 |
| 3 | C1. Tablas con RLS y sin `FORCE` | 11 | 0 |
| 3 | C2. Funciones `SECURITY DEFINER` con dueño distinto de `agroconnect_definer` | 16 (12 antes de `002` a `006`) | 0 |
| 3 | C3. Funciones `SECURITY DEFINER` sin `search_path` fijo | 0 | 0 |
| 3 | C6. Atributos de la cuenta de la API (superusuario, `BYPASSRLS`, `CREATEROLE`, `CREATEDB`) | No existe la cuenta | 0 |
| 3 | C7. Entradas de `pg_default_acl` | 0 | 4 o más |
| 3 | `prisma migrate deploy` con el migrador del contrato sobre una base nueva | Sin ejecutar | Aplica las 13 migraciones existentes |
| 4 | Suite del API contra `schema=agroconnect` con los roles del contrato | No se ejecuta | Verde |
| 4 | La sonda de disponibilidad lee una tabla con la cuenta de la API | `SELECT 1` | Una tabla real |
| 5 | Dos peticiones intercaladas sobre la misma conexión | Sin prueba | Cada una ve solo sus filas; un valor que no es UUID ve 0 |
| 6 | Pruebas `002` a `006` en `ejecutar.sh` | 226 OK en verde | 226 OK y las de R2, R3 y R6, también con `FORCE` |
| 7 | `id_usuario` en los validadores de MongoDB | `long` o `int` | Texto con patrón UUID (si SCRUM-23 mantiene MongoDB) |
| 8 | `docs/diccionario-datos.md --check` en CI | No existe | Verde; modelos y migraciones leídos del repositorio |

## 9. Cumplimiento

```bash
# Pruebas de las reglas de pedidos, en rojo sin cada corrección y en verde con ella
database/commercial/pruebas/ejecutar.sh --antes-y-despues

# FORCE ROW LEVEL SECURITY: hoy 0 coincidencias
git grep -n "FORCE ROW" -- . ':!docs/adr'

# Modelos y migraciones reales (hoy 11 y 13)
grep -c '^model ' apps/api/prisma/schema.prisma
ls apps/api/prisma/migrations | grep -vc migration_lock
```

```sql
-- C1. Tablas con RLS y sin FORCE
SELECT count(*) FROM pg_class
WHERE relkind = 'r' AND relrowsecurity AND NOT relforcerowsecurity AND relnamespace = 'agroconnect'::regnamespace;

-- C2. Funciones SECURITY DEFINER con dueño distinto de agroconnect_definer
SELECT count(*) FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
WHERE p.prosecdef AND p.pronamespace = 'agroconnect'::regnamespace AND r.rolname <> 'agroconnect_definer';

-- C3. Funciones SECURITY DEFINER sin search_path fijo
SELECT count(*) FROM pg_proc p
WHERE p.prosecdef AND p.pronamespace = 'agroconnect'::regnamespace
  AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) c WHERE c LIKE 'search_path=%');

-- C4. Tablas con dueño distinto de agroconnect_owner
SELECT count(*) FROM pg_tables WHERE schemaname = 'agroconnect' AND tableowner <> 'agroconnect_owner';

-- C5. Columnas de identidad de usuario que no son uuid
SELECT count(*) FROM information_schema.columns WHERE table_schema = 'agroconnect'
  AND column_name IN ('id_usuario', 'id_comprador', 'id_calificador', 'id_calificado') AND data_type <> 'uuid';

-- C6. Atributos que la cuenta de la API no debe tener
SELECT rolsuper::int + rolbypassrls::int + rolcreaterole::int + rolcreatedb::int
FROM pg_roles WHERE rolname = 'agroconnect_api';

-- C7. Privilegios por defecto del contrato
SELECT count(*) FROM pg_default_acl;
```

Con el esquema comercial en `public` (hoy), cambiar `agroconnect` por `public` en C1 a C5 da los valores de §8; en C4 se excluye `spatial_ref_sys`, que crea PostGIS. C6 y C7 miden el contrato ya aprovisionado.

## 10. Evidencia

- **Código verificado (commit `c3d7538`):** `apps/api/prisma/schema.prisma`, `apps/api/prisma/seed.ts`, `apps/api/prisma/databaseUrl.ts`, `apps/api/src/prisma/prisma.service.ts`, `apps/api/src/health/health.controller.ts`, `PrismaPlotRepository.ts`, `PrismaUserRepository.ts`, `database/commercial/` (`schema.sql`, `security*.sql`, `integrity.sql`, `sync.sql`, `mongo-init.js`, `reconciliar-sync.sh`, `actualizaciones/001`), `docs/evidencias/2026-11-30/`, `render.yaml`, `.github/workflows/ci.yml`, `docs/runbook-despliegue-postgres.md`, `docs/plan-migracion-supabase-docker-2026-11-27.md`.
- **Reglas de pedidos y sus pruebas:** `database/commercial/actualizaciones/002_precio_unitario_desde_publicacion.sql`, `003_maquina_de_estados.sql`, `004_liberacion_idempotente_de_stock.sql`, `005_escritura_acotada_de_pedidos.sql` y `006_sincronizacion_de_pedidos_sin_lineas.sql`, con `database/commercial/pruebas/` (20, 75, 33, 78 y 20 comprobaciones). Respaldo de la máquina de estados: RF-07 y CU-07 (`docs/actividades/entregables/02-rf-ecommerce.md:157-176`, `03-cu-ecommerce.md:222-248`). La concurrencia de la liberación se comprobó con dos sesiones: la segunda esperó unos 2 s el bloqueo de la primera, liberó 0 líneas y el saldo quedó en 10. La de la `005`, agregar una línea contra cancelar el mismo pedido, también con dos sesiones y un disparador temporal que duerme 3 s tras la reserva: con el bloqueo, la cancelación esperó 2,1 s, quedaron 2 líneas liberadas y el saldo en 100; con la guarda sin el bloqueo, la cancelación terminó en 0,1 s y quedó una línea sin liberar con el saldo en 95.
- **Verificaciones del 2026-12-06 en PostgreSQL 16.4 (PostGIS 3.4.3)**, con roles temporales que se borraron al terminar: §2.2 filas 1 a 11; la propuesta de R1; el contrato de roles completo con conexiones reales del migrador, la API, el respaldo y un rol cualquiera (Anexo A, texto idéntico al ejecutado); y las consultas C1 a C7.
- **Documentación externa:** PostgreSQL 16 (`CREATE TRIGGER`, columnas generadas, `ALTER TABLE … FORCE ROW LEVEL SECURITY`, `ALTER DEFAULT PRIVILEGES`) y Prisma (`set_config` dentro de una transacción; `@@schema` estable desde Prisma ORM 6.13), consultadas el 2026-12-06.
- **Jira:** SCRUM-23 «Documentar la decisión técnica sobre PostgreSQL/PostGIS y justificar el uso futuro o no uso de MongoDB», estado «En revisión» (2026-12-06).

### Al aceptar este ADR

- [ ] Cambiar el estado a «Aceptada» con la fecha de aprobación.
- [ ] Agregar la fila de ADR-033 a `docs/adr/README.md` (pertenece al PR #127; la línea está en el mensaje del commit de este ADR).
- [ ] Alinear `docs/runbook-despliegue-postgres.md:17-21` y `docs/plan-migracion-supabase-docker-2026-11-27.md:156-176` con el contrato de §5.2.
- [ ] Agregar a `database/commercial/README.md` el aviso de que cada módulo queda superado por su migración.
- [ ] Abrir una tarea de Jira por paso, y el ADR del módulo de pedidos (`ADR-022:23`).
- [ ] Enlazar el ADR en el índice de ADRs de Obsidian.

## Anexo A. SQL de referencia del contrato de roles

Se ejecutó con conexiones reales de cada rol sobre PostgreSQL 16.4, con los nombres cambiados mecánicamente (`agroconnect_*` por nombres de prueba, schema `agroconnect` por otro). Las claves se pasan como variables de `psql` y no se escriben en ningún archivo.

### A.1 Aprovisionamiento (una vez, como administrador del servidor, conectado a la base `agroconnect`)

```sql
-- A.1 Aprovisionamiento (una vez, como administrador del servidor, conectado a la base «agroconnect»).
-- La base la crea y conserva el administrador: el migrador no puede borrarla ni cambiar su configuración.

CREATE ROLE agroconnect_owner    NOLOGIN;                                     -- dueño del schema, tablas y secuencias
CREATE ROLE agroconnect_definer  NOLOGIN BYPASSRLS;                           -- dueño de las funciones SECURITY DEFINER
CREATE ROLE agroconnect_app      NOLOGIN;                                     -- destino de GRANT y de CREATE POLICY ... TO
CREATE ROLE agroconnect_migrator LOGIN PASSWORD :'clave_migrador' IN ROLE agroconnect_owner, agroconnect_definer;
CREATE ROLE agroconnect_api      LOGIN PASSWORD :'clave_api'      IN ROLE agroconnect_app;   -- cuenta de DATABASE_URL
CREATE ROLE agroconnect_backup   LOGIN PASSWORD :'clave_backup'   BYPASSRLS;                  -- solo lectura

-- Las extensiones las crea el administrador: el migrador no es superusuario (20260928041427_init_auth, línea 2).
CREATE EXTENSION IF NOT EXISTS postgis;

CREATE SCHEMA agroconnect AUTHORIZATION agroconnect_owner;
REVOKE CONNECT ON DATABASE agroconnect FROM PUBLIC;
GRANT  CONNECT ON DATABASE agroconnect TO agroconnect_migrator, agroconnect_api, agroconnect_backup;
GRANT  USAGE ON SCHEMA agroconnect TO agroconnect_app, agroconnect_definer, agroconnect_backup;
GRANT  CREATE ON SCHEMA agroconnect TO agroconnect_definer;

-- Privilegios por defecto. FOR ROLE es obligatorio: sin él solo cubren lo que cree quien ejecuta este script.
ALTER DEFAULT PRIVILEGES FOR ROLE agroconnect_owner IN SCHEMA agroconnect
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO agroconnect_app, agroconnect_definer;
ALTER DEFAULT PRIVILEGES FOR ROLE agroconnect_owner IN SCHEMA agroconnect
  GRANT USAGE, SELECT ON SEQUENCES TO agroconnect_app, agroconnect_definer;
ALTER DEFAULT PRIVILEGES FOR ROLE agroconnect_owner IN SCHEMA agroconnect
  GRANT SELECT ON TABLES TO agroconnect_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE agroconnect_owner IN SCHEMA agroconnect
  GRANT SELECT ON SEQUENCES TO agroconnect_backup;
-- Las funciones nuevas no las ejecuta cualquiera: cada migración concede EXECUTE. Esta forma es global
-- (sin IN SCHEMA), porque dentro de un schema solo se pueden agregar privilegios.
ALTER DEFAULT PRIVILEGES FOR ROLE agroconnect_owner   REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE agroconnect_definer REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- search_path en cada rol de LOGIN: no se hereda por pertenencia a un rol de grupo.
ALTER ROLE agroconnect_api      IN DATABASE agroconnect SET search_path = agroconnect, public;
ALTER ROLE agroconnect_migrator IN DATABASE agroconnect SET search_path = agroconnect, public;
ALTER ROLE agroconnect_backup   IN DATABASE agroconnect SET search_path = agroconnect, public;
-- Todo lo que cree el migrador queda a nombre del dueño.
ALTER ROLE agroconnect_migrator IN DATABASE agroconnect SET role = agroconnect_owner;
```

### A.2 Patrón de una migración (la ejecuta `agroconnect_migrator`)

```sql
-- A.2 Patrón de una migración (la ejecuta agroconnect_migrator con `prisma migrate deploy`).
-- Se escribe a mano: Prisma no representa funciones, disparadores ni políticas.

CREATE TABLE pedido (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_usuario uuid NOT NULL,                      -- FK a users(id) en la migración real
  total      numeric NOT NULL DEFAULT 0
);

-- RLS y FORCE van juntos, en la misma migración.
ALTER TABLE pedido ENABLE ROW LEVEL SECURITY;
ALTER TABLE pedido FORCE  ROW LEVEL SECURITY;

-- La identidad llega como UUID por set_config(..., true) dentro de la transacción de la petición.
-- Un valor que no es UUID da NULL y la política no ve filas (en lugar de un error de conversión).
CREATE FUNCTION rls_current_user() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN v ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN v::uuid END
  FROM (SELECT NULLIF(current_setting('app.current_user_id', true), '') AS v) s
$$;
GRANT EXECUTE ON FUNCTION rls_current_user() TO agroconnect_app, agroconnect_definer;

CREATE POLICY propio ON pedido FOR ALL TO agroconnect_app
  USING (id_usuario = rls_current_user()) WITH CHECK (id_usuario = rls_current_user());

-- Una función SECURITY DEFINER se crea con el rol de las funciones (el migrador es miembro de ese rol).
BEGIN;
SET LOCAL ROLE agroconnect_definer;
CREATE FUNCTION contar_pedidos() RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = agroconnect, pg_temp AS $$
  SELECT count(*) FROM agroconnect.pedido
$$;
GRANT EXECUTE ON FUNCTION contar_pedidos() TO agroconnect_app;
COMMIT;
```

Con ese contrato, la cuenta de la API ve solo las filas de la identidad que fija en la transacción (2 de 3 en la prueba y 0 sin `set_config`), no puede crear tablas, funciones ni extensiones, no puede asumir el rol del dueño ni el de las funciones, no puede quitar `FORCE`, y el migrador, aunque es el dueño, ve 0 filas por el `FORCE`.
