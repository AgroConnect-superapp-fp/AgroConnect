/**
 * Generador del documento OpenAPI 3.1 a partir de los esquemas Zod (ADR-015).
 *
 * OpenAPI 3.1 usa JSON Schema 2020-12 como dialecto de esquemas, y Zod 4 lo
 * produce nativamente con `z.toJSONSchema`. Así el contrato vive una sola vez
 * (Zod) y el OpenAPI es un artefacto derivado, verificado por `check:drift`.
 *
 * Los refinements de Zod (`.refine`, `.trim`, `.toLowerCase`) no son
 * representables en JSON Schema y se omiten del documento; la validación
 * autoritativa siempre es el esquema Zod que consume el servidor.
 */

import type { OpenApiDocument } from "./openapi/support";
import { API_SERVERS, API_TAGS, buildInfo } from "./openapi/metadata";
import { adminPaths } from "./openapi/paths/admin";
import { authPaths } from "./openapi/paths/auth";
import { buildComponents } from "./openapi/components";
import { plotsPaths } from "./openapi/paths/plots";
import { productsPaths } from "./openapi/paths/products";
import { profilePaths } from "./openapi/paths/profile";
import { uploadsPaths } from "./openapi/paths/uploads";

export type { OpenApiDocument };

export function buildOpenApiDocument(): OpenApiDocument {
  return {
    openapi: "3.1.0",
    info: buildInfo(),
    servers: API_SERVERS,
    tags: API_TAGS,
    paths: {
      ...authPaths(),
      ...plotsPaths(),
      ...profilePaths(),
      ...productsPaths(),
      ...adminPaths(),
      ...uploadsPaths(),
    },
    components: buildComponents(),
  };
}
