/**
 * Información general del documento OpenAPI: versión, convenciones, servidores y etiquetas.
 */
import { ROLE_NAMES, SELF_REGISTRABLE_ROLE_NAMES } from "../authSchemas";
import { ACCESS_COOKIE, REFRESH_COOKIE, code, codeList } from "./support";
import type { OpenApiDocument } from "./support";

/* ────────────────────────────────────────────────────────────────────────────
 * Hechos del runtime que el contrato documenta (cada uno con su origen)
 * ──────────────────────────────────────────────────────────────────────────── */

/** Debe coincidir con `version` de `apps/api/package.json`. */
const API_VERSION = "1.1.2";

export const API_SERVERS: OpenApiDocument["servers"] = [
  {
    url: "/api/v1",
    description: "Prefijo global de la API (`app.setGlobalPrefix`).",
  },
];

export const API_TAGS: OpenApiDocument["tags"] = [
  {
    name: "Auth",
    description:
      "Registro, verificación de correo, sesión (login, refresh, logout) y recuperación de contraseña.",
  },
  {
    name: "Profile",
    description: "Perfil del usuario autenticado.",
  },
  {
    name: "Admin",
    description: "Administración de usuarios (solo administrador).",
  },
  {
    name: "Geography",
    description: "Parcelas y búsqueda geoespacial (PostGIS).",
  },
  {
    name: "Marketplace",
    description: "Catálogo de productos y moderación.",
  },
  {
    name: "Uploads",
    description: "Firma de subida directa a Cloudinary.",
  },
];

export function buildInfo(): OpenApiDocument["info"] {
  const selfRegistrableRoles = codeList(SELF_REGISTRABLE_ROLE_NAMES);

  return {
    title: "AgroConnect API",
    version: API_VERSION,
    description: [
      "Contrato de la API REST de AgroConnect (plataforma B2B+B2C agropecuaria para Colombia rural), generado desde los esquemas Zod de @agroconnect/contracts (ADR-015, contract-first). Guía para el equipo de pruebas: docs/api/contrato-primer-flujo.md.",
      "",
      "**Convenciones**",
      "- Todas las rutas cuelgan de `/api/v1`. `/health`, `/health/ready` y `/docs` viven en la raíz y no forman parte de este contrato.",
      '- Éxito: `{ "success": true, "data": …, "message": … }`. Error: `ErrorBody` (`{ "success": false, "error": { "code", "message", "details"? }, "correlationId" }`); `error.code` es el valor estable para pruebas automáticas.',
      `- Sesión: cookies httpOnly ${code(ACCESS_COOKIE)} y ${code(REFRESH_COOKIE)} (esquemas de seguridad \`sessionCookie\` y \`refreshCookie\`). Las respuestas nunca devuelven tokens en el cuerpo.`,
      "- CSRF: todo método mutante (POST, PUT, PATCH, DELETE) exige la cabecera `X-Requested-With: XMLHttpRequest` y que el `Origin` (o `Referer`) pertenezca a `CORS_ORIGIN`; si no, 403 `FORBIDDEN`.",
      "- Cada respuesta incluye la cabecera `x-correlation-id`; el cliente puede enviarla (`^[A-Za-z0-9._-]{1,64}$`) para trazar una petición.",
      `- Roles: la extensión \`x-roles\` de cada operación lista los roles autorizados (${codeList(ROLE_NAMES)}). Las operaciones públicas declaran \`security: []\`.`,
      `- Auto-registro: solo ${selfRegistrableRoles}; \`administrador\` se asigna con \`adminUsersUpdateRole\` o con los scripts operativos.`,
    ].join("\n"),
  };
}
