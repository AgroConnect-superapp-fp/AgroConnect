# Registro de decisiones de arquitectura (ADR) — AgroConnect

Hay dos series de ADR:

- **ADR-001 a ADR-007:** pertenecen al informe oficial **PT-AR-ARQ-01 §10** en Notion.
- **ADR-008 en adelante:** continúan esa numeración y viven en este directorio. Los archivos usan prefijo de 4 dígitos.
- **ADR-0001:** es una decisión operativa anterior a esta convención y conserva su número.

| ADR                                                     | Decisión                                                                            | Estado                             |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------- |
| ADR-001                                                 | Flutter para la app móvil                                                           | Sustituida por ADR-012             |
| ADR-002                                                 | PostgreSQL 16 + PostGIS                                                             | Aceptada — implementada            |
| ADR-003                                                 | Cloudinary para multimedia                                                          | Aceptada — implementada            |
| ADR-004                                                 | React + Vite SPA (sin Next.js)                                                      | Aceptada — implementada            |
| ADR-005                                                 | Clean Architecture de 4 capas                                                       | Aceptada — implementada            |
| ADR-006                                                 | UUID local + Last-Write-Wins offline                                                | Planificada                        |
| ADR-007                                                 | Leaflet + OpenStreetMap                                                             | Aceptada — implementada            |
| [ADR-0001](0001-estrategia-imagenes-externas.md)        | Estrategia de imágenes externas                                                     | Aceptada — implementada            |
| [ADR-008](0008-monolito-modular.md)                     | Monolito modular                                                                    | Aceptada                           |
| [ADR-009](0009-stack-backend-nestjs.md)                 | Núcleo backend NestJS 11 + Prisma 7 + Node 24                                       | Aceptada                           |
| [ADR-010](0010-estrategia-de-sesion.md)                 | Sesión 100 % cookie httpOnly + CSRF de origen (familias/Argon2id implementados)     | Aceptada — implementada            |
| [ADR-011](0011-politica-poliglota.md)                   | Política políglota: núcleo homogéneo, bordes políglotas                             | Aceptada                           |
| [ADR-012](0012-app-movil-expo.md)                       | App móvil con Expo / React Native                                                   | Aceptada (sustituye a ADR-001)     |
| [ADR-013](0013-motor-de-rutas-externo.md)               | Rutas óptimas con motor externo (`RouteOptimizer`)                                  | Aceptada                           |
| [ADR-014](0014-servicio-agro-intelligence-python.md)    | Satélite Python `agro-intelligence`                                                 | Aceptada (post-MVP)                |
| [ADR-015](0015-monorepo-contract-first.md)              | Monorepo npm workspaces + Turborepo, contract-first                                 | Aceptada                           |
| [ADR-016](0016-pendientes-post-cutover.md)              | Pendientes post-cutover: PWA (implementada), retiro legacy, refresh/Argon2, release | Aceptada parcialmente              |
| [ADR-017](0017-property-map-decomposition.md)           | Descomposición progresiva de `PropertyMap` (2021 líneas)                            | Aceptada — Fases 1-4 implementadas |
| [ADR-018](0018-dependabot-12.md)                        | Ventana Dependabot 12: CLI 12 + minimatch/deepmerge; core/TS7 bloqueados            | Aceptada — alcance parcial         |
| [ADR-019](0019-marketplace-api-propia.md)               | Marketplace sobre API propia y retiro de Supabase/PostgREST                         | Aceptada — 2.3a/2.3b implementadas |
| [ADR-020](0020-perfiles-empresa-transportista.md)       | Perfiles de empresa y transportista (2c)                                            | Aceptada — implementada            |
| [ADR-021](0021-cloudinary-firmado-imagenes-producto.md) | Subida firmada a Cloudinary y edición de imágenes por propietario                   | Aceptada — implementada            |
| [ADR-022](0022-marketplace-vitrina.md)                  | Marketplace vitrina sin precio/inventario en el MVP                                 | Aceptada — implementada            |
| [ADR-023](0023-moderacion-previa-productos.md)          | Moderación previa de productos con rol administrador                                | Aceptada — implementada            |
| [ADR-024](0024-fase-3-router-datos-ui.md)               | Fase 3 frontend: React Router 7, TanStack Query, `src/shared/ui` y URLs estables    | Aceptada — F1–F4 implementadas     |
| [ADR-025](0025-tipos-openapi-sin-cliente-runtime.md)   | Tipos OpenAPI generados como guard de contrato, sin cliente HTTP runtime           | Aceptada — implementada            |
| [ADR-026](0026-alcance-datos-mvp-vs-modelo-objetivo.md) | Alcance de datos: MVP implementado vs modelo comercial objetivo | Sustituida por ADR-029 |
| [ADR-027](0027-control-acceso-datos-rls-mvp.md) | Control de acceso a datos: API autoritativa y RLS objetivo | Aceptada para el MVP |
| [ADR-028](0028-rpo-rto-respaldo-restauracion.md) | RPO, RTO y restauración de datos | Aceptada — validada con simulacro |
| [ADR-029](0029-ruta-b-modelo-comercial-completo.md) | Ruta B: implementación del modelo comercial completo | Aceptada — en ejecución |
| [ADR-030](0030-fuente-unica-sincronizacion-y-ambiente-objetivo.md) | Fuente única de datos derivados, sincronización por entidad y ambiente objetivo en Docker | Aceptada |
| [ADR-031](0031-enmienda-stack-backend-nestjs.md) | Enmienda de ADR-009: estado real del stack NestJS y fronteras entre módulos | Propuesta |
| [ADR-032](0032-fachada-publica-por-modulo.md) | Fachada pública por módulo y puerto de verificación de sesión | Propuesta |

Para una decisión nueva, copia la estructura de cualquier ADR: Estado, Fecha, Decisores, Relacionado, Contexto, Decisión, Alternativas y Consecuencias. Enlázala aquí y en el índice de ADRs de Obsidian.
