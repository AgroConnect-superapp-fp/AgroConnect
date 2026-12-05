# AgroConnect

Plataforma de comercio agrícola **B2B + B2C** que conecta directamente a productores rurales colombianos con consumidores finales y compradores empresariales, eliminando la intermediación innecesaria. Los productores pueden publicar sus productos, gestionar inventarios incluso con conexión intermitente, recibir pagos con los medios que ya usan, coordinar entregas y construir reputación; los compradores acceden a búsqueda sencilla, precios transparentes, productos frescos rastreables desde el origen, alertas de vencimiento y canales alternos para regiones con poca señal.

**Proyecto Formativo ADSO — SENA · Ficha 3292136**
Centro de Comercio y Turismo · Regional Quindío · Programa Análisis y Desarrollo de Software (código 228118)
**Metodología:** RUP + Scrum (Scrum Guide 2020) · **Esfuerzo:** 410 Story Points en 12 sprints

[![CI](https://github.com/AgroConnect-superapp-fp/AgroConnect/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/AgroConnect-superapp-fp/AgroConnect/actions/workflows/ci.yml)
[![Node](https://img.shields.io/badge/node-%E2%89%A5%2024-339933?logo=node.js&logoColor=white)](.nvmrc)
[![Pruebas](https://img.shields.io/badge/pruebas-462%20backend%20%C2%B7%20155%20unit%20%C2%B7%2018%20E2E-brightgreen)](https://github.com/AgroConnect-superapp-fp/AgroConnect/actions/workflows/ci.yml)
[![Deploy](https://img.shields.io/badge/producci%C3%B3n-Vercel%20%C2%B7%20Render-000000?logo=vercel&logoColor=white)](https://agroconnectpreview.vercel.app)
[![Licencia](https://img.shields.io/badge/licencia-Todos%20los%20derechos%20reservados-red)](LICENSE)

---

## Información del proyecto

| Atributo             | Valor                                                                                                                                     |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Nombre oficial       | AgroConnect                                                                                                                               |
| Tipo                 | Marketplace dual B2B y B2C agropecuario para Colombia rural                                                                               |
| Alcance              | 17 módulos funcionales (M01–M17)                                                                                                          |
| Trazabilidad oficial | 68 RF · 30 RNF · 66 CU · 69 HU · 6 actores                                                                                                |
| Documentación fuente | Notion: PT-PP-01, PT-ERS-01, PT-ECU-01, PT-AR-ARQ-01, PT-IGS-01, PT-PP-02, PT-PS-01, PT-MTC-01, PT-MU-01, PT-OPS-01, PT-EVD-01 y ADR-0001 |

### Equipo Scrum

| Rol               | Nombre                             |
| ----------------- | ---------------------------------- |
| Scrum Master      | Nelson Fabián Gallego Sánchez      |
| Product Owner     | Juan David Ferrer Castillo         |
| Desarrollador 1   | Carlos Andrés Zuluaga Atehortua    |
| Desarrollador 2   | Santiago Palacio Tovar             |
| Asesor pedagógico | Instructor SENA ADSO Ficha 3292136 |

---

## Problema y propuesta de valor

En Colombia, miles de productores rurales comercializan sus cosechas a través de cadenas de intermediación largas y fragmentadas que erosionan su rentabilidad: el productor recibe apenas entre el 15 % y el 30 % del precio final pagado por el consumidor. A esto se suman la volatilidad de precios por asimetrías de información, la baja adopción tecnológica, la informalidad de las transacciones y la falta de trazabilidad sanitaria verificable. En el eslabón opuesto, los compradores urbanos y empresariales pagan precios elevados por alimentos cuyo origen y frescura son difíciles de comprobar, mientras una porción significativa de la producción perecedera se pierde por falta de canales de venta oportunos.

AgroConnect responde con una plataforma que integra cuatro capacidades diferenciales:

1. **Operación multicanal y offline-first (M14)** — sincronización idempotente con UUID local y resolución Last-Write-Wins, cola local de sincronización, notificaciones SMS y acceso por código USSD para zonas sin conectividad estable.
2. **Pagos locales colombianos (M15)** — PSE, Nequi, Daviplata, Bre-B y Transfiya, con generación de CUFE y facturación electrónica en XML UBL 2.1 conforme a la Resolución 165 de 2023 de la DIAN.
3. **Geolocalización rural (M16)** — PostgreSQL 16 + PostGIS para cobertura veredal y municipal, rutas óptimas y cálculo geoespacial nativo.
4. **Productos perecederos (M17)** — control de cadena de frío, alertas escalonadas de vencimiento (72/48/24 h) y trazabilidad sanitaria conforme a la Resolución ICA 824 de 2022.

---

## Módulos funcionales (17)

| Módulo | Nombre                                             |
| ------ | -------------------------------------------------- |
| M01    | Gestión de Inicio y Panel General                  |
| M02    | Gestión de Usuarios y Perfiles                     |
| M03    | Marketplace Agropecuario                           |
| M04    | Gestión de Inventarios                             |
| M05    | Comunicación Interna                               |
| M06    | Gestión Logística                                  |
| M07    | Gestión de Pedidos                                 |
| M08    | Pagos y Transacciones                              |
| M09    | Panel Administrativo                               |
| M10    | Seguridad y Control                                |
| M11    | Soporte y Ayuda                                    |
| M12    | Inteligencia Artificial AgroBot                    |
| M13    | Gestión de Compras                                 |
| M14    | Funcionamiento Multicanal y Sincronización Offline |
| M15    | Pagos y Métodos Locales                            |
| M16    | Geolocalización y Logística Rural                  |
| M17    | Manejo de Productos Perecederos                    |

### Actores del sistema (6)

Productor Agrícola · Comprador (B2C y B2B) · Transportista · Administrador · Soporte y Moderador · AgroBot (asistente automatizado).

---

## Arquitectura

La arquitectura oficial (PT-AR-ARQ-01, v1.0) sigue **Clean Architecture** (Robert C. Martin) con cuatro capas concéntricas y regla estricta de dependencias, complementada con **Domain-Driven Design** y patrones GoF:

| Capa           | Responsabilidad                                                                           |
| -------------- | ----------------------------------------------------------------------------------------- |
| Domain         | Entidades, Value Objects, Aggregates y eventos de dominio. Sin dependencias externas.     |
| Application    | Casos de uso, DTOs, mappers e interfaces (ports) de repositorios. Solo depende de Domain. |
| Infrastructure | Implementaciones Prisma, adaptadores de servicios externos (Cloudinary, JWT, correo).     |
| Interface      | Controllers REST, middleware, validación y serialización.                                 |

Reglas clave del diseño:

- El dominio **no conoce** Prisma ni Express; la inversión de dependencias se hace por interfaces (`import { PrismaClient }` está prohibido fuera de infraestructura).
- Los 17 módulos se agrupan en 3 bounded contexts: Identidad y Acceso, Catálogo y Marketplace, Transacciones y Servicios Complementarios.
- **Offline-first**: UUID v4 local por entidad, Last-Write-Wins con timestamps lógicos, con excepciones controladas para inventario, aceptación de pedidos y pagos (idempotency key).
- **Geoespacial nativo**: `GEOGRAPHY(Point, 4326)`, índices GiST y funciones `ST_Distance`, `ST_Within`, `ST_Intersects`, `ST_DWithin`. Los cálculos de distancia y área nunca se hacen en JavaScript.
- Patrones aplicados: Repository, Use Case, Strategy (pagos), Circuit Breaker, Outbox y Observer (AgroBot).

### Decisiones arquitectónicas destacadas (ADR)

| ADR     | Decisión                                                            |
| ------- | ------------------------------------------------------------------- |
| ADR-002 | PostgreSQL 16 LTS + PostGIS sobre Oracle/PostgreSQL 15              |
| ADR-003 | Cloudinary para activos multimedia                                  |
| ADR-004 | React + Vite como SPA (sin Next.js)                                 |
| ADR-005 | Clean Architecture de 4 capas                                       |
| ADR-006 | UUID local + Last-Write-Wins para operación offline                 |
| ADR-007 | Leaflet + OpenStreetMap (Google Maps está prohibido en el proyecto) |

---

## Stack tecnológico

| Capa         | Tecnologías                                                                                                       |
| ------------ | ----------------------------------------------------------------------------------------------------------------- |
| Frontend     | React 19 + Vite 8 + TypeScript 6 (strict) + Tailwind CSS 4 + Leaflet 1.9 (OpenStreetMap) + PWA (vite-plugin-pwa)  |
| Backend      | Node.js 24 + NestJS 11 + Prisma 7 + TypeScript 5.9 (strict) + Zod                                                 |
| Persistencia | PostgreSQL 16 + PostGIS 3.4 + Prisma 7 (driver adapter `@prisma/adapter-pg`)                                      |
| Seguridad    | JWT + refresh tokens rotativos, Argon2id (bcrypt como fallback), Helmet, rate limiting, Pino con redacción de PII |
| Pruebas      | Jest 30 + Supertest (backend) · Vitest (frontend unitarias) · Playwright (E2E)                                    |
| Assets       | Cloudinary (transformaciones y CDN)                                                                               |

**Design system:** verde primario `#2E7D32`, amarillo acento `#F9A825`, tipografías Inter (UI) y Merriweather (contenido), touch targets mínimos de 48×48 px y contraste WCAG AA.

---

## Estructura del repositorio

```
AgroConnect/
├── apps/api/    # API NestJS — Clean Architecture + DDD
│   ├── prisma/  # Esquema y migraciones (PostgreSQL 16 + PostGIS)
│   ├── src/     # config, shared y módulos (identity, geography, marketplace, uploads)
│   └── tests/   # unitarias, integración y dobles de prueba
└── frontend/    # SPA React + PWA (vite-plugin-pwa)
    ├── src/     # auth (M02), componentes de mapa y UI, servicios
    ├── public/  # PWA generada por Vite e iconografía
    └── e2e/     # Pruebas end-to-end con Playwright
```

---

## Estado implementado (incrementos 1–2c + marketplace propio)

### M02 — Gestión de Usuarios y Perfiles

API `/api/v1/auth` con flujo completo de registro, autenticación y seguridad de cuenta:

| Método | Ruta                   | Propósito                                                                        |
| ------ | ---------------------- | -------------------------------------------------------------------------------- |
| POST   | `/register`            | Registro multi-rol (productor, comprador, empresa, transportista)                |
| POST   | `/login`               | Autenticación con JWT                                                            |
| POST   | `/refresh`             | Renovación con rotación de refresh token                                         |
| POST   | `/logout`              | Revocación del refresh token                                                     |
| POST   | `/forgot-password`     | Token de recuperación de un solo uso (30 min)                                    |
| POST   | `/reset-password`      | Restablecimiento y revocación de sesiones                                        |
| POST   | `/verify-email`        | Verificación de correo                                                           |
| POST   | `/resend-verification` | Reenvío del enlace de verificación                                               |

Perfiles específicos: productor (finca), empresa (tipo, NIT, ubicación) y transportista (vehículo, placa, capacidad, cobertura, cadena de frío y vigencias de SOAT/licencia).

### Perfil autenticado (`/api/v1/profile/me`)

| Método | Ruta          | Propósito                                    |
| ------ | ------------- | -------------------------------------------- |
| GET    | `/profile/me` | Consulta el usuario y su perfil de rol       |
| PATCH  | `/profile/me` | Actualiza solo el bloque del rol autenticado |

El servidor autoriza por rol: productor → finca; empresa → razón social, dirección, tipo y ubicación; transportista → vehículo, placa, capacidad, cobertura, cadena de frío y vigencias. El NIT, el rol y los identificadores no son editables desde este endpoint.

Características: contraseñas con **Argon2id** (bcrypt legacy con rehash transparente), unicidad de correo/documento/celular validada en servidor, refresh tokens con familia/generación y detección de reuso, verificación de correo obligatoria antes de la sesión, rate limiting, autorización de tratamiento de datos (Ley 1581 de 2012) y errores estandarizados con `correlationId`.

### M16 — Base geoespacial

- Parcelas almacenadas como polígono `geometry(Polygon, 4326)`; un trigger de PostGIS deriva el centroide (`geography(Point, 4326)`) y el área. Ambas columnas tienen índice GiST y la búsqueda por radio usa `ST_DWithin` sobre el centroide en `/api/v1/plots/nearby`.
- Frontend: mapa Leaflet + OpenStreetMap con 4 capas base (OSM, satélite Esri, topográfico, CartoDB), clustering de fincas, heatmap de productividad y herramientas de dibujo de parcelas.

### M03 — Marketplace sobre API propia y PWA

- Marketplace React sobre `GET /api/v1/products` (NestJS + Prisma + PostgreSQL): mapa, KPIs, distribución por cultivo y tarjetas de fincas.
- Filtros de búsqueda, cultivo, departamento, municipio y certificación, con paginación validada por contrato Zod.
- Publicación autenticada (`POST /api/v1/products`) con `SessionAuthGuard`, autorización por rol y carga de imágenes desde el panel del productor.
- **Moderación previa:** las publicaciones nacen en `pending`; `GET /products` solo muestra `approved` y el administrador aprueba/rechaza desde `GET /products/pending`, `PATCH /products/:id/moderation` y la pantalla **Revisar publicaciones** de su panel. Las cuentas administrador se aprovisionan con `npm run create:admin -w @agroconnect/api`; no hay auto-registro.
- **Vitrina:** sin precio, unidad ni inventario hasta cerrar pagos y logística (ADR-022).
- Subida firmada a Cloudinary (`POST /api/v1/uploads/signature`): el secreto se queda en el backend y el navegador recibe una firma de corta duración.
- Edición de imágenes por propietario (`PATCH /api/v1/products/:id`) desde el modal; el productor no puede modificar productos ajenos.
- Imágenes de cultivos con créditos (autor · licencia) en la galería, fallback automático por cultivo (`SafeImage`) y LQIP por proveedor (Unsplash/Wikimedia/Cloudinary).
- Respaldo de datos de demostración con aviso visible cuando la API de productos no responde.
- PWA: manifest y service worker con `vite-plugin-pwa`; el build genera un precache final con `index.html`, JS, CSS e imágenes, más caché de Cloudinary y tiles del mapa.

### Calidad

- 462 pruebas backend (NestJS; 91.89 % líneas / 80.17 % ramas) · 155 pruebas unitarias de frontend (Vitest; 93.19 % líneas / 80.85 % ramas de lógica crítica; cobertura global de `src` 32,34 %, pendiente) · 18 pruebas E2E (Playwright: autenticación real, modo demo, marketplace, mapa móvil, publicación, perfiles, imágenes y accesibilidad axe).

---

## Puesta en marcha

### Backend

```bash
# 1. Base de datos PostgreSQL 16 + PostGIS 3.4
docker run -d --name agroconnect-postgres \
  -e POSTGRES_USER=agroconnect \
  -e POSTGRES_PASSWORD=agroconnect_dev \
  -e POSTGRES_DB=agroconnect_dev \
  -p 5434:5432 postgis/postgis:16-3.4

# 2. Dependencias y entorno
cd apps/api
npm install
cp .env.example .env
openssl rand -hex 32   # JWT_ACCESS_SECRET
openssl rand -hex 32   # JWT_REFRESH_SECRET

# 3. Migraciones y servidor
npx prisma generate
npx prisma migrate dev
npm run dev            # http://localhost:4000
```

Verificación: `curl http://localhost:4000/health`.

### Frontend

```bash
cd frontend
npm install
cp .env.example .env.local   # completar VITE_API_URL y claves públicas
npm run dev                   # http://localhost:5173
```

### Pruebas

```bash
cd apps/api && npm test -- --coverage   # unitarias + integración (91.89 % líneas / 80.17 % ramas)
cd frontend && npm run test:unit       # unitarias (Vitest)
cd frontend && npm run test:e2e        # E2E (levanta API y web)
```

---

## Despliegue (Vercel)

- **URL de producción:** https://agroconnectpreview.vercel.app
- **Proyecto:** `agro-connect/agroconnectpreview` · **Root Directory:** `frontend` · Node 24.x
- **Variables de entorno (Production/Preview):** `VITE_API_URL`, `VITE_CLOUDINARY_CLOUD_NAME`. La subida se firma en la API; no se expone ningún secreto.

> **Nota de infraestructura (plan Hobby):** Vercel no permite conectar repositorios privados de organizaciones sin plan Pro, por lo que la Git Integration nativa no está activa. El job `deploy` del CI es el respaldo automático y es *fail-closed*: si falta `VERCEL_TOKEN` o el token no tiene acceso al proyecto, el pipeline falla en lugar de omitir el despliegue.

**Acceso de demostración:** el botón **«🚀 Explorar la demo (sin registro)»** del inicio permite entrar al mercado sin cuenta. El **registro e inicio de sesión reales están bloqueados temporalmente** porque la base PostgreSQL de la API no está disponible; la recuperación está documentada en `docs/runbook-recuperacion-supabase.md`. En local requieren una base PostgreSQL operativa y ejecutar el backend.

**Deploy manual (procedimiento vigente)** — desde la raíz del repo, con sesión `vercel login` activa:

```bash
npx vercel deploy --prod --yes --archive=tgz
```

**Verificación post-deploy:** `curl -I https://agroconnectpreview.vercel.app` debe responder `200` y el marketplace debe cargar las 12 propiedades con sus imágenes y créditos.

### Backend de autenticación (Render)

El backend NestJS (`apps/api`) + Prisma + PostgreSQL se despliega como **Web Service en Render** (plan free) con el Blueprint `render.yaml` de la raíz (Infraestructura como Código).

- **URL del servicio (producción):** https://agroconnect-api-5t7n.onrender.com — `GET /health` → 200
- **Base de datos:** PostgreSQL administrado por la API, esquema `agroconnect` (runtime con `DATABASE_SCHEMA=agroconnect`). La instancia histórica de Supabase está `ENOTFOUND`; `/health/ready` y el login responden 503 hasta desplegar la nueva base. El marketplace ya no depende de Supabase.
- **Registro e inicio de sesión reales:** bloqueados mientras la base de la API no esté disponible; el modo demo y el marketplace con API propia siguen operativos.
- En Vercel: `VITE_API_URL=https://agroconnect-api-5t7n.onrender.com` (Production).

Despliegue (resumen): Blueprint `render.yaml` → `DATABASE_URL` del PostgreSQL administrado → `DATABASE_SCHEMA=agroconnect` → Manual Deploy. Migraciones: `cd apps/api && DATABASE_URL="<postgres-url>" npx prisma migrate deploy`; seed opcional: `npm run seed:products -w @agroconnect/api`.

> Nota free tier: el servicio se suspende tras ~15 min de inactividad y despierta en ~1 min en la primera petición.

> Detalle operativo completo en `docs/despliegue.md` (guía interna del proyecto).

> Para desplegar con PostgreSQL propio (sin Supabase), sigue `docs/runbook-despliegue-postgres.md`; incluye migraciones, seed, smoke test de Cloudinary y verificación de `/health/ready`.

---

## Sincronización entre entornos (local · GitHub · Notion · Obsidian)

Un **manifiesto de hechos canónicos** (`tools/alignment-check/manifest.json`) centraliza los datos compartidos —URLs, stack, cifras de trazabilidad (17·68·30·66·69·6), conteos de pruebas (462 · 155 · 18), visibilidad del repositorio y última release— y un verificador comprueba que los cuatro entornos manejen la misma información **sin incongruencias**. No son espejos: cada entorno conserva su rol; el mecanismo garantiza que los hechos compartidos sean idénticos y, ante cada ❌, indica exactamente **qué actualizar** (`→ hint`).

```bash
node tools/alignment-check/check-alignment.mjs        # local + GitHub (+ API) + Obsidian
node tools/alignment-check/check-alignment.mjs --all  # + Notion (requiere NOTION_AGROCONNECT_TOKEN)
node tools/alignment-check/check-alignment.mjs --ci   # solo repo (lo ejecuta el CI en cada push)
node tools/alignment-check/check-alignment.mjs --json # salida para automatización
```

**Detección en el momento del cambio (instalar una vez por clon):**

```bash
bash tools/alignment-check/install-git-hook.sh   # hook pre-push: bloquea el push si el README deriva
```

| Entorno                     | Rol                       | Qué vive aquí                                                                            | Cuándo se toca                                        |
| --------------------------- | ------------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| **Directorio del proyecto** | Operación y código        | Código, IaC (`render.yaml`, `vercel.json`, `docker-compose.yml`), README, CHANGELOG      | Cada cambio de implementación                         |
| **GitHub**                  | Fuente técnica del equipo | Repositorio público, releases/tags, CI (6 jobs + CodeQL), rulesets, Dependabot           | Cada push (vía PR); releases al cerrar versión        |
| **Obsidian**                | Conocimiento enlazado     | Notas de estudio: Estado del Proyecto, índice, guía de sustentación, dashboards Dataview | Cuando el cambio aporta contexto de estudio/operación |
| **Notion**                  | SSOT documental SENA      | Documentos PT-* oficiales, matriz de trazabilidad, PT-OPS-01 (hub operativo)             | Cuando el cambio afecta documentación oficial         |

**Flujo ante un cambio que toque un hecho compartido:**

1. Aplica el cambio en su **entorno fuente** (p. ej. el README local).
2. Si el hecho en sí cambió (URL, cifra, versión, visibilidad), actualiza `manifest.json`.
3. Ejecuta `check-alignment.mjs --all` y corrige cada ❌ siguiendo su **hint** (señala el archivo o página exacta).
4. El **CI bloquea** cualquier push cuyo README derive del manifiesto (job `alignment`) y el **hook pre-push** te avisa antes incluso de subirlo.

---

## Cumplimiento normativo colombiano

| Norma                                             | Aplicación en el sistema                                                                    |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Ley 1581 de 2012 + Decreto 1377 de 2013           | Protección de datos personales (Habeas Data) y autorización de tratamiento en el registro   |
| Ley 527 de 1999                                   | Validez probatoria de mensajes de datos y comercio electrónico                              |
| Ley 1480 de 2011, modificada por Ley 2439 de 2024 | Estatuto del Consumidor: retracto (5 días hábiles), reversión (15 días) y entrega (30 días) |
| Resolución 165 de 2023 DIAN                       | Facturación electrónica con CUFE y XML UBL 2.1 (M15)                                        |
| Resolución ICA 824 de 2022 y modificatorias       | Registro y trazabilidad de productos perecederos (M17)                                      |
| Decreto 1500 de 2007                              | Trazabilidad origen-destino de productos                                                    |
| Resolución 2674 de 2013 INVIMA                    | Buenas Prácticas de Manufactura                                                             |
| Decreto 2200 de 2019                              | Cadena de frío en transporte de perecederos                                                 |

---

## Enlaces del proyecto

- **Notion (SSOT documental):** repositorio de plantillas PT-PP-01, PT-ERS-01, PT-ECU-01, PT-AR-ARQ-01, PT-IGS-01, PT-PP-02, PT-PS-01, PT-MTC-01, PT-MU-01, PT-OPS-01, PT-EVD-01 y ADR-0001.
- **Jira (SSOT operativo):** tablero SCRUM del proyecto.
- **GitHub:** organización `AgroConnect-superapp-fp`.

---

## Créditos

**Institución:** SENA — Análisis y Desarrollo de Software (ADSO), Ficha 3292136, Centro de Comercio y Turismo, Regional Quindío.
**Año:** 2026. Construido con tecnologías 100 % open source.

### Créditos de imágenes

Fotografías de cultivos usadas en el prototipo del mercado:

| Cultivo         | Archivo                                                                                                                                  | Autor/a                       | Licencia                                                       |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | -------------------------------------------------------------- |
| Banano          | [Magdalena zona bananera.jpg](https://commons.wikimedia.org/wiki/File:Magdalena_zona_bananera.jpg)                                       | Claudia Marcela Bolaño Castro | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| Café            | [Coffee tree in Hacienda Guayabal, Colombia.jpg](https://commons.wikimedia.org/wiki/File:Coffee_tree_in_Hacienda_Guayabal,_Colombia.jpg) | Bernard Gagnon                | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| Café            | [Coffea arabica 2.jpg](https://commons.wikimedia.org/wiki/File:Coffea_arabica_2.jpg)                                                     | Kızıldeniz                    | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| Café            | [Coffea arabica, coffee beans .jpg](https://commons.wikimedia.org/wiki/File:Coffea_arabica,_coffee_beans_.jpg)                           | Renjusplace                   | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| Arroz           | [Blond and green rice fields.jpg](https://commons.wikimedia.org/wiki/File:Blond_and_green_rice_fields.jpg)                               | Basile Morin                  | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| Palma de aceite | [Oil palm plantation in Mersing District.jpg](https://commons.wikimedia.org/wiki/File:Oil_palm_plantation_in_Mersing_District.jpg)       | Wee Hong                      | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| Cacao           | [Cacao fruit in Côte d'Ivoire (11).JPG](<https://commons.wikimedia.org/wiki/File:Cacao_fruit_in_C%C3%B4te_d%27Ivoire_(11).JPG>)          | Hanay                         | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| Cacao           | [Theobroma cacao fruit.jpg](https://commons.wikimedia.org/wiki/File:Theobroma_cacao_fruit.jpg)                                           | Bernard Gagnon                | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) |
| Caña de azúcar  | [Sugarcane plantation 01.jpg](https://commons.wikimedia.org/wiki/File:Sugarcane_plantation_01.jpg)                                       | Filo gèn'                     | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| Yuca            | [Cassava plants.jpg](https://commons.wikimedia.org/wiki/File:Cassava_plants.jpg)                                                         | Munkaila Sulemana             | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |

Además se usan fotografías de [Unsplash](https://unsplash.com/license) (banano, maíz y café) bajo la licencia Unsplash.

> La galería de detalle de la app muestra el crédito (autor · licencia) de cada imagen.
> Si la API de productos no responde, el prototipo muestra datos de demostración con un aviso visible.

> Documentación elaborada por el equipo Scrum AgroConnect con base en el set documental oficial del proyecto formativo.

---

## Contribución

El flujo de trabajo, las convenciones de commits y los gates de calidad están en [`CONTRIBUTING.md`](CONTRIBUTING.md). Los reportes de vulnerabilidades siguen [`SECURITY.md`](SECURITY.md).

## Licencia

**Todos los derechos reservados** — proyecto formativo SENA ADSO (Ficha 3292136). Ver [`LICENSE`](LICENSE) para el detalle.

> Las fotografías de terceros conservan sus licencias originales (CC BY-SA / Unsplash), detalladas en «Créditos de imágenes».
