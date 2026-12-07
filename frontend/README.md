# AgroConnect — Frontend

Aplicación web de AgroConnect: **React 19 + Vite 8 + TypeScript 6 + Tailwind CSS 4**, con **React Router 7**, **TanStack Query 5** y **Leaflet + OpenStreetMap** para la capa geoespacial.

## Arranque

```bash
npm install
npm run dev          # http://localhost:5173 (requiere la API en http://localhost:4000)
```

Variables de entorno: copia `.env.example` a `.env.local` y completa:

| Variable | Uso |
|---|---|
| `VITE_API_URL` | URL de la API (default `http://localhost:4000`) |
| `VITE_CLOUDINARY_CLOUD_NAME` | Nube de Cloudinary para resolver imágenes |
| `VITE_ERROR_REPORT_URL` | Endpoint opcional para errores de cliente; si falta, no se envía nada |
| `VITE_CONTACT_EMAIL` | Correo público del pie del marketplace. Opcional: si falta, no se muestra ninguno |
| `VITE_CONTACT_PHONE` | Teléfono público del pie del marketplace. Opcional: si falta, no se muestra ninguno |
| `VITE_ENABLE_DEMO_DATA` | Solo desarrollo: `true` muestra el catálogo de demostración sin API. Apagada por defecto y **siempre ignorada en el build de producción** |

El catálogo de demostración (10 fincas ficticias) solo se muestra con la sesión
de demostración explícita («Explorar la demo») o con `VITE_ENABLE_DEMO_DATA` en
desarrollo, siempre bajo el aviso fijo «Datos de demostración, no son reales» y
sin calcular las cifras de la cabecera. Fuera de ese modo, si la API falla se
muestra un estado de error con «Reintentar» (o los datos reales ya guardados en la
caché, marcados como «datos guardados»).

Las subidas a Cloudinary se firman en el backend; el frontend nunca recibe el
secreto.

## Comandos

| Comando | Función |
|---|---|
| `npm run dev` | Servidor de desarrollo |
| `npm run build` | Build de producción (`tsc -b && vite build` + service worker) |
| `npm run lint` | ESLint con 0 warnings |
| `npm run test` / `npm run test:unit` | Pruebas unitarias y de componentes (Vitest) |
| `npm run test:e2e` | Playwright (levanta API y web automáticamente) |
| `npm run test:preview` | Smoke del build: sirve `dist/` y verifica `/` y `/marketplace` |
| `npm run quality` | Prettier + ESLint fix |

## Mapa de rutas

| Ruta | Pantalla | Acceso |
|---|---|---|
| `/` | `WelcomeScreen` | Público |
| `/roles` | `RoleSelectionScreen` | Público |
| `/registro` | `RegisterScreen` | Público |
| `/login` | `LoginScreen` | Público (redirige si hay sesión) |
| `/recuperar` | `ForgotPasswordScreen` | Público |
| `/reset` | `ResetPasswordScreen` (`?token=`) | Público |
| `/verificar` | `VerifyEmailScreen` (`?token=`) | Público |
| `/panel` | `DashboardScreen` | Autenticado |
| `/perfil` | `ProfileScreen` | Autenticado |
| `/publicar` | `PublishProductScreen` | `productor` |
| `/moderacion` | `ModerationScreen` | `administrador` |
| `/marketplace` | `MarketplacePrototype` (lazy) | Público |
| `*` | `NotFoundScreen` | Público |

Los enlaces heredados `/?resetToken=...` y `/?verifyToken=...` se redirigen a
`/reset?token=...` y `/verificar?token=...`; el token se borra del historial.
`returnTo` se valida con `safeReturnTo` (origen interno).

## Estructura

```
src/
├── app/                     # Router, guardas, providers y resolución lazy de pantallas
├── auth/                    # Módulo de acceso (M02): API, contexto, esquemas y pantallas
├── components/              # Mapa Leaflet, galería, upload, modal y ErrorBoundary
├── features/marketplace/    # Shell, filtros, mapa, resultados, distribución y pie
├── services/                # apiClient, productos, perfil, parcelas y Cloudinary
├── shared/
│   ├── api/                 # QueryClient, queryKeys y hooks TanStack Query
│   └── ui/                  # Button, Input, Field, Card, Badge, Alert, Modal, Toast…
├── data/                    # Catálogo mock para el modo demo
├── types/                   # Tipos de dominio del frontend
└── MarketplacePrototype.tsx # Composición del marketplace (estado de selección)
```

### Capa de datos

- `QueryClientProvider` único en `src/app/providers.tsx`.
- Claves centralizadas en `src/shared/api/queryKeys.ts`.
- `useProducts`, `usePendingProducts`, `useProfile`, `usePlots` y
  `useNearbyPlots`; mutaciones con invalidación de catálogo/pendientes.
- Reintentos solo para errores de red (`ApiError.status === 0`, máximo 2).
- Logout, demo-logout y sesión expirada ejecutan `queryClient.clear()`.

## PWA y modo sin conexión

- **Registro y actualizaciones** (`src/pwa`): `registerType: 'prompt'` con el módulo
  virtual de vite-plugin-pwa, importado de forma diferida. Una versión nueva espera
  hasta que la persona pulse «Recargar» en el aviso «Hay una nueva versión, recarga
  para actualizar» (el botón envía `SKIP_WAITING` al service worker). Los usuarios
  con el service worker anterior pasan a la versión nueva una vez, al cerrar todas
  las pestañas.
- **Service worker**: `scripts/generate-sw.mjs` lo genera tras el build con el
  precache real; `scripts/sw-runtime-caching.mjs` define, para `vite.config.ts` y para
  ese script, el ciclo de vida y las reglas de caché. El build falla si el `sw.js` no
  es JavaScript válido o le falta `SKIP_WAITING`, la caché del catálogo o la
  estrategia `NetworkFirst`.
- **Lectura sin conexión (etapa 1)**: solo `GET /api/v1/products` (lista pública) con
  `NetworkFirst`: espera 4 s a la red y, si falla o tarda, responde lo último guardado.
  Esa respuesta sale del service worker como una `Response` nueva con la cabecera
  `x-agroconnect-from-cache: 1` (también listada en `Access-Control-Expose-Headers`);
  la que llega de la red no la lleva. Vigencia máxima de 24 h, sellada con una
  cabecera propia porque `Date` no es legible en respuestas CORS. Nunca se guardan
  `/auth`, `/profile`, `/plots`, `/admin`, `/products/pending` ni `/products/:id`
  (llevan `Cache-Control: no-store` o son privados). Sin cola de escritura: queda como
  etapa 2 del backlog.
- **Interfaz**: `useOnlineStatus` y el aviso «Sin conexión». El catálogo se marca como
  «datos guardados» cuando hay una lista en pantalla y, o bien la última actualización
  falló (la API respondió con error, o no respondió en 5 s y el service worker no tenía
  respaldo), o bien el navegador reporta que no hay conexión (`navigator.onLine` es
  `false`). La lista solo vive en la memoria de la pestaña: al recargar sin conexión la
  entrega el service worker y se marca igual por `navigator.onLine`.
  **Limitación conocida**: si el navegador cree tener red pero la API no responde o
  tarda más de 4 s, el service worker entrega la última lista guardada (hasta 24 h) y la
  pantalla la trata como actual: no muestra «datos guardados» y las cifras de la
  cabecera se calculan con ella. El service worker ya marca esa respuesta con
  `x-agroconnect-from-cache`, pero `apiRequest` solo devuelve el cuerpo y el cliente aún
  no lee la cabecera; queda pendiente hasta que `apiClient.ts` exponga la respuesta.
  Las imágenes de Cloudinary y las teselas del mapa siguen en `CacheFirst`.

## Pruebas

```bash
npm run test                         # Vitest (unitarias + RTL)
npm run test:coverage                # Vitest + umbral 80 % (excluye cableado de rutas)
npm run test:e2e                     # Playwright
npm run test:e2e -- e2e/a11y.spec.ts # Gate axe WCAG 2.1 A/AA
npm run test:preview                 # Smoke del build de producción
```

La cobertura unitaria mide lógica crítica (servicios, API, hooks, routing, guards, tipos y utilidades): 92,77 % líneas / 80,31 % ramas. Excluye pantallas, `screenRoutes.tsx` y los hooks de Leaflet/upload, cubiertos por E2E. Sobre todo `src/`, la cobertura global es ~31 %: ampliarla es deuda técnica abierta.

Los E2E viven en `e2e/` y usan `webServer` (API en `4100`, web en `5173`).
Requieren la base `agroconnect_test` migrada; `global-setup.ts` siembra productos
demo y el administrador E2E de forma idempotente. El gate axe cubre `/login`,
`/registro`, `/marketplace` y `/moderacion`.

## Design system

- Verde `#2E7D32` · Amarillo `#F9A825` · Verde oscuro `#1B5E20`.
- Tipografías Inter (UI) + Merriweather (contenido), autoalojadas con Fontsource en
  `src/fonts.css`: subconjunto latino, solo woff2 y `font-display: swap`. Inter Variable
  (48 kB, un archivo para todos los pesos) se pide al pintar texto; Merriweather (49 kB
  por peso, 400 y 700) solo cuando hay texto con `font-serif`. El build falla si emite
  otra fuente (`scripts/generate-sw.mjs`) y el service worker precachea las tres.
- Touch targets ≥ 48×48 px · Contraste WCAG AA · foco visible.
- Tokens en `src/index.css` (`@theme` de Tailwind 4); primitivos en
  `src/shared/ui`.

## Presupuesto

Bundle inicial medido tras el hardening de producción (26/11/2026): **109,4 KB gzip** desde
`dist/index.html`, por debajo del límite de 200 KB de `SPEC.md` §10. Cualquier
dependencia nueva debe medirse antes de mergear.

## Decisiones relacionadas

- `docs/adr/0024-fase-3-router-datos-ui.md` (router, datos, UI y URLs).
- `docs/adr/0017-property-map-decomposition.md` (mapa).
- `docs/adr/0022-marketplace-vitrina.md`, `docs/adr/0023-moderacion-previa-productos.md`.
