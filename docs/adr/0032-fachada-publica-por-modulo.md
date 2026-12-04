# ADR-032 — Fachada pública por módulo y puerto de verificación de sesión

- **Estado:** Propuesta (pendiente de aprobación del equipo)
- **Fecha:** 2026-12-03
- **Autor:** Scrum Master y responsable de backend y arquitectura
- **Decisores:** Equipo AgroConnect (aprobación pendiente por Pull Request; dos revisiones, porque toca el control de acceso)
- **Relacionado:** [ADR-008](0008-monolito-modular.md) (brecha que cierra), [ADR-010](0010-estrategia-de-sesion.md), [ADR-015](0015-monorepo-contract-first.md), [ADR-031](0031-enmienda-stack-backend-nestjs.md) (enmienda de ADR-009 que registra esta brecha)
- **Convención de citas:** `archivo:línea` sobre el commit `c3d7538`, verificado el 2026-12-03.

## 1. Contexto y problema

ADR-008 decide un monolito modular con una fachada pública por módulo. El monolito, un despliegue con una base de datos, las 4 capas y el gate en CI existen. La fachada pública y la regla que la haría cumplir no existen.

| ADR-008 | Decide | Hoy | Estado |
|---|---|---|---|
| `ADR-008:24` | Un despliegue y una base de datos, con schema lógico por módulo | Un despliegue y una base de datos. Un solo schema (ADR-031 §5.1, Prisma multi-schema) | Parcial. El schema por módulo queda diferido |
| `ADR-008:25` | Capas por módulo. Expone solo su API pública (`index.ts`) | 4 capas en `identity`, `geography` y `marketplace`; `uploads` tiene 2. 0 `index.ts` bajo `apps/api/src/modules/` | Brecha |
| `ADR-008:26-30` | Comunicación por fachada o por eventos. Ningún módulo importa repositorios, entidades ni tablas de otro | 13 importaciones de `identity/presentation/**`. `IdentityModule` exporta `USER_REPOSITORY` y `TOKEN_SERVICE`. 0 eventos | Brecha. Los eventos quedan diferidos |
| `ADR-008:31` | Reglas de dependencia verificadas en CI con dependency-cruiser | `arch:check` corre en CI (`.github/workflows/ci.yml:72-73`) con 8 reglas (capas, ciclos, cliente Prisma y dirección de `shared`) y ninguna entre módulos de negocio (`apps/api/.dependency-cruiser.js:17-119`) | Parcial |

`ADR-015:31` repite la misma promesa: «dependency-cruiser impide importar el interior de otro módulo».

**Evidencia**

- **Las 13 importaciones.** `geography` 6 (`apps/api/src/modules/geography/presentation/controllers/PlotController.ts:38-41`, `apps/api/src/modules/geography/presentation/geography.module.ts:12-13`), `marketplace` 4 (`apps/api/src/modules/marketplace/presentation/controllers/ProductController.ts:38-39`, `apps/api/src/modules/marketplace/presentation/marketplace.module.ts:5-6`) y `uploads` 3 (`apps/api/src/modules/uploads/presentation/controllers/UploadController.ts:6-7`, `apps/api/src/modules/uploads/presentation/uploads.module.ts:4`). Por tipo: 9 guards (`SessionAuthGuard`, `AuthThrottlerGuard` y `RolesGuard`, 3 veces cada uno), 1 decorador (`Roles`) y 3 `IdentityModule`.
- **Dirección.** La dependencia es unidireccional: `identity` no importa de ningún otro módulo, y `geography`, `marketplace` y `uploads` no se importan entre sí. Las 13 apuntan a `identity/presentation/`; ninguna importa su `domain`, `application` ni `infrastructure`.
- **Fuga por inyección.** `IdentityModule` exporta `USER_REPOSITORY`, un repositorio, y `TOKEN_SERVICE` (`apps/api/src/modules/identity/presentation/identity.module.ts:268-269`). Fuera de `identity` nadie los referencia (`git grep` sobre `HEAD`). Con toda probabilidad se exportan para que Nest construya `SessionAuthGuard` (`apps/api/src/modules/identity/presentation/guards/SessionAuthGuard.ts:19-22`) en los módulos que lo usan.
- **Medición.** La regla `module-public-api-only` de abajo, probada fuera del repositorio el 2026-12-03, da 13 errores sobre el código actual (130 módulos, 425 dependencias).

## 2. Decisión

Se propone cerrar la brecha en cinco pasos, cada uno en un Pull Request pequeño, y hacer cumplir la frontera con una regla de dependency-cruiser.

**Regla propuesta para `apps/api/.dependency-cruiser.js`.** Usa la coincidencia de grupos de dependency-cruiser (`$1` en `to.pathNot`):

```js
{
  name: 'module-public-api-only',
  severity: 'error',
  comment: 'Un módulo solo importa de otro a través de su index.ts.',
  from: { path: '^src/modules/([^/]+)/' },
  to: {
    path: '^src/modules/([^/]+)/',
    pathNot: ['^src/modules/$1/', '^src/modules/[^/]+/index\\.ts$'],
  },
}
```

**Plan de implementación (fuera de este ADR; una tarea por paso)**

1. Línea base: agregar la regla con severidad `warn`. Resultado esperado hoy: 13 avisos.
2. Puerto `SESSION_VERIFIER` en `identity`. Encapsula lo que hoy hace `SessionAuthGuard.canActivate`: verificar el token, cargar el usuario y exigir estado activo y correo verificado (`apps/api/src/modules/identity/presentation/guards/SessionAuthGuard.ts:24-56`). El guard depende solo de ese puerto. `IdentityModule` lo exporta y deja de exportar `USER_REPOSITORY` y `TOKEN_SERVICE`.
3. `apps/api/src/modules/identity/index.ts` exporta `IdentityModule`, `SessionAuthGuard`, `AuthThrottlerGuard`, `RolesGuard`, `Roles` y `SESSION_VERIFIER`. Los otros tres módulos crean un `index.ts` que exporta solo su `*Module`.
4. Migrar las 13 importaciones a esos `index.ts`. `apps/api/src/app.module.ts` queda fuera de la regla propuesta (su `from` es `src/modules/`), pero conviene migrarlo para que el composition root use las mismas fachadas. Mover `apps/api/tests/unit/geography/rolesGuard.test.ts` y `apps/api/tests/unit/marketplace/sessionAuthGuard.test.ts` a `apps/api/tests/unit/identity/`: hoy prueban guards de `identity` desde carpetas de otros módulos, y el segundo importa la entidad y los puertos de dominio de `identity` (`apps/api/tests/unit/marketplace/sessionAuthGuard.test.ts:2-5`).
5. Subir la regla a `error`. Aceptación: `npm run arch:check` en 0 violaciones con 9 reglas.

## 3. Consecuencias y riesgos

- El paso 2 toca el control de acceso de toda la API (ADR-010: cookie `httpOnly`, `iss` y `aud`, rol desde la base de datos, correo verificado). Exige pruebas de regresión de sesión antes del merge (`apps/api/tests/unit/identity/session.test.ts`, `apps/api/tests/integration/identity.e2e.test.ts`).
- `ThrottlerModule.forRoot` se registra en 3 módulos (`apps/api/src/modules/identity/presentation/identity.module.ts:62`, `apps/api/src/modules/marketplace/presentation/marketplace.module.ts:29`, `apps/api/src/modules/uploads/presentation/uploads.module.ts:11`). En la versión instalada (6.8.0) `ThrottlerModule` es `@Global` (`node_modules/@nestjs/throttler/dist/throttler.module.js:61`), así que probablemente basta un registro. Verificarlo antes de decidir dónde vive `AuthThrottlerGuard`. No se analizó el efecto sobre los contadores de rate limit.
- Fuera de alcance: eventos y outbox (ADR-031 §5.1, diferida), y schema por módulo (ADR-031 §5.1, diferida).

## 4. Cumplimiento

- `find apps/api/src/modules -name index.ts` debe listar los cuatro módulos al terminar el plan.
- `npm run arch:check -w @agroconnect/api` debe dar 0 violaciones con 9 reglas.
