# Contribuir a AgroConnect

¡Gracias por tu interés! Este es un **proyecto formativo (SENA ADSO — Ficha 2026)**
y su desarrollo sigue las convenciones descritas aquí y en
[`SPEC.md`](.opencode/SPEC.md).

El repositorio oficial es
[`AgroConnect-superapp-fp/AgroConnect`](https://github.com/AgroConnect-superapp-fp/AgroConnect)
y su rama de integración es `develop` (no existe una rama `staging`). El tablero
del equipo es Jira (proyecto `SCRUM`, `agroconnect.atlassian.net`); GitHub
Projects ya no es necesario como tablero temporal.

## Requisitos del entorno

| Herramienta | Versión | Nota |
|---|---|---|
| Node.js | **≥ 20 (recomendado 24 — ver `.nvmrc`)** | `nvm use` |
| npm | ≥ 10 | Se usa el lockfile por proyecto |
| Docker + Compose | reciente | `docker compose up -d` levanta PostgreSQL 16 + PostGIS 3.4 en `localhost:5434` |
| Git | reciente | Flujo de ramas descrito abajo |

## Flujo de trabajo (Git Flow simplificado)

```
main        ← sólo merges de develop o hotfix/* (nunca commits directos)
develop     ← integración; recibe feature/*
feature/*   ← nueva funcionalidad (sale de develop, vuelve a develop)
hotfix/*    ← corrección urgente (sale de main, vuelve a main y develop)
```

1. Crea tu rama **desde `develop`**. El nombre incluye el módulo, la HU, el CU o
   el documento relacionado, en minúsculas y con guiones (los identificadores
   como `M02` o `PT-ERS-01` van tal cual) y sin nombres personales. Ejemplos:
   `feature/M02-HU02-login`, `docs/PT-ERS-01-baseline`, `test/PT-PP-02-CU13`,
   `fix/M02-session-expired`, `chore/ci-...`.
2. Commits pequeños y atómicos con **Conventional Commits**:
   `feat|fix|docs|chore|refactor|test|ci|build|perf|style|revert(alcance): mensaje`.
   Los cambios de seguridad usan `fix(security): mensaje` o `feat(security): mensaje`.
3. Abre un **Pull Request** con la plantilla (todo cambio pasa por PR). Requisitos:
   - **CI en verde** (lint · type-check · pruebas · build · E2E · alineación).
   - **Aprobaciones**: 1 hacia `develop` y 2 hacia `main`. Nadie aprueba su propio PR.
   - **Dos revisiones** si el cambio es de seguridad, autenticación, migraciones
     de base de datos o contratos.
   - **Revisores obligatorios** según la [matriz por área](#revisiones-de-código).
4. Se integra hacia `develop` (política del equipo desde el Sprint 13: **squash merge**; hasta el
   Sprint 12 se usó *merge commit*, y GitHub aún permite ambos), dentro de las
   [ventanas de merge normales](#ritmo-semanal-y-ventanas-de-merge), y se
   **borra la rama** tras el merge.

> **Protección efectiva**: el repositorio aplica *rulesets* activos — `main`
> exige Pull Request + todos los checks del CI, y `develop` exige los checks
> (los pushes directos quedan bloqueados en ambas ramas).
>
> **Nota (2026-12-03)**: las aprobaciones y revisiones de arriba son la
> **política del equipo**. La protección técnica vigente en GitHub (*rulesets*)
> todavía exige **0 aprobaciones**, así que hoy esa política se cumple por
> acuerdo del equipo y GitHub no la impone. SCRUM-28 («Flujo de trabajo del
> equipo») se encarga de alinear los *rulesets* con ella; esta nota se retira
> cuando coincidan.

## Gates de calidad (ejecutar antes de cada commit)

```bash
# Backend (desde la raíz del repositorio)
npm run lint -w @agroconnect/api         # 0 errores permitidos
npm run typecheck -w @agroconnect/api    # tsc --noEmit
npm run arch:check -w @agroconnect/api   # reglas de dependencia entre capas
npm run test:coverage -w @agroconnect/api # cobertura ≥ 80% (bloquea el merge)
npm run check:drift                      # el OpenAPI coincide con los esquemas Zod
npm audit --audit-level=critical         # 0 vulnerabilidades críticas (igual que el CI)

# Frontend
npm run lint -w agroconnect-frontend
npx tsc -b                               # dentro de frontend/
npm run build -w agroconnect-frontend    # verifica el bundle (presupuesto: < 200 KB gzip inicial)
npm run check:api-types -w agroconnect-frontend
npx playwright test                      # E2E (en CI o contra el entorno local)
```

## Convenciones de código

- **TypeScript estricto**: prohibido `any` (usar `unknown` + type guards).
- **Clean Architecture**: el dominio no conoce Prisma, Express ni HTTP.
- **Geoespacial**: los cálculos de distancia/área se hacen en PostGIS, nunca en JS.
- **Mapas**: Leaflet + OpenStreetMap (Google Maps está prohibido en este proyecto).
- **Logs**: Pino con Correlation ID; `console.log` no se acepta en producción.
- **Secretos**: jamás en el repositorio; usar `.env` local (ver `.env.example`).
- **Errores**: errores de dominio tipados; nunca capturar y silenciar.

## Revisiones de código

- Sé amable y específico en los comentarios; propone, no impongas.
- Los PRs deben ser **pequeños y revisables**; justifica cualquier cambio grande.
- La documentación (README, CHANGELOG) se actualiza en el mismo PR cuando aplique.

Revisores obligatorios por área:

| Área | Responsable | Revisores |
|---|---|---|
| Frontend | Santiago | Fabián |
| Backend y API | Fabián | Santiago o Ferrer |
| Base de datos y migraciones | Santiago | Ferrer y Fabián |
| Seguridad y autenticación | Fabián | Santiago y Ferrer |
| Plan de pruebas | Ferrer | Santiago |
| Requisitos y prototipo | Santiago | Ferrer |
| Casos de uso y manual técnico | Fabián | Santiago |

## Ritmo semanal y ventanas de merge

- **Lunes**: planeación y creación de ramas.
- **Martes y jueves, de 4:00 a 5:00 p. m.**: ventanas de merge normales.
- **Miércoles**: validación integrada.
- **Viernes**: pruebas, demo y documentación. No se hacen merges normales el
  viernes por la tarde (solo hotfix justificados).

## Definición de terminado

Una tarea pasa al estado *Terminado* solo si cumple todo lo siguiente:

- Código o documento actualizado.
- RF, HU, CU y módulo relacionados.
- Prueba asociada.
- Evidencia revisada.
- Revisión de otro integrante.
- Registro actualizado en GitHub y Notion.
- Sin bloqueos.

Si algo no se puede comprobar, el estado es *En revisión*, *Bloqueado* o
*Pendiente*, nunca *Terminado*.

## Reportes de seguridad

No abras un issue público para vulnerabilidades: sigue [`SECURITY.md`](SECURITY.md).
