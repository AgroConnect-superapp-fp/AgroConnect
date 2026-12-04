/**
 * Soporte para construir el documento OpenAPI (ADR-015): tipos, hechos del runtime con su origen,
 * constructores de respuestas y de operaciones. No define rutas ni componentes.
 */
import { z } from "zod";
import { ROLE_NAMES } from "../authSchemas";

export interface OpenApiDocument {
  openapi: "3.1.0";
  info: {
    title: string;
    version: string;
    description: string;
  };
  servers: { url: string; description?: string }[];
  tags: { name: string; description: string }[];
  paths: Record<string, Record<string, unknown>>;
  components: {
    schemas: Record<string, unknown>;
    responses: Record<string, unknown>;
    parameters: Record<string, unknown>;
    headers: Record<string, unknown>;
    securitySchemes: Record<string, unknown>;
  };
}

export type JsonObject = Record<string, unknown>;

type RoleName = (typeof ROLE_NAMES)[number];

type HttpMethod = "get" | "post" | "patch" | "delete";

type Tag =
  "Auth" | "Profile" | "Admin" | "Geography" | "Marketplace" | "Uploads";

type ComponentKind = "schemas" | "responses" | "parameters" | "headers";

/** Cookies de sesión: `apps/api/src/modules/identity/presentation/http/session.ts`. */
export const ACCESS_COOKIE = "access_token";

export const REFRESH_COOKIE = "refresh_token";

/** `apps/api/src/shared/config/env.ts`: valores por defecto del límite de tasa. */
const DEFAULT_RATE_LIMIT_MAX_ATTEMPTS = 5;

const DEFAULT_RATE_LIMIT_WINDOW_MINUTES = 15;

export const PRODUCER_AND_ADMIN: readonly RoleName[] = [
  "productor",
  "administrador",
];

export const ADMIN_ONLY: readonly RoleName[] = ["administrador"];

export const PROFILE_EDITORS: readonly RoleName[] = [
  "productor",
  "comprador_b2b",
  "transportista",
];

export const code = (value: string): string => `\`${value}\``;

export const codeList = (values: readonly string[]): string =>
  values.map(code).join(", ");

/* ────────────────────────────────────────────────────────────────────────────
 * Utilidades de composición del documento
 * ──────────────────────────────────────────────────────────────────────────── */

export const ref = (kind: ComponentKind, name: string) => ({
  $ref: `#/components/${kind}/${name}`,
});

export const schemaRef = (name: string) => ref("schemas", name);

/** JSON Schema de un esquema Zod, tipado como objeto genérico. */
export const toJsonSchema = (
  schema: z.ZodType,
  options?: Parameters<typeof z.toJSONSchema>[1],
): JsonObject => z.toJSONSchema(schema, options) as JsonObject;

/** Copia el esquema agregando `description` a las propiedades indicadas. */
export function describeProperties(
  schema: JsonObject,
  descriptions: Record<string, string>,
): JsonObject {
  const properties = (schema.properties ?? {}) as Record<string, JsonObject>;

  for (const name of Object.getOwnPropertyNames(descriptions)) {
    if (!(name in properties)) {
      // Si el esquema Zod cambia, el generador falla en vez de documentar un
      // campo que ya no existe.
      throw new Error(`El esquema no declara la propiedad "${name}"`);
    }
  }

  return {
    ...schema,
    properties: Object.fromEntries(
      Object.entries(properties).map(([name, property]) => [
        name,
        name in descriptions
          ? { ...property, description: descriptions[name] }
          : property,
      ]),
    ),
  };
}

export const withDescription = (
  schema: JsonObject,
  description: string,
): JsonObject => ({
  ...schema,
  description,
});

/** Convierte una propiedad en opcional (la quita de `required`). */
export function withOptionalProperty(
  schema: JsonObject,
  property: string,
  description: string,
): JsonObject {
  const described = describeProperties(schema, { [property]: description });
  const required = ((schema.required ?? []) as string[]).filter(
    (name) => name !== property,
  );
  const result: JsonObject = { ...described };

  if (required.length > 0) {
    result.required = required;
  } else {
    delete result.required;
  }

  return result;
}

/**
 * Convierte el JSON Schema de un objeto Zod en parámetros `in: query` de
 * OpenAPI (uno por propiedad). Los campos con `.default()` no son obligatorios.
 */
export const queryParameters = (jsonSchema: JsonObject): JsonObject[] => {
  const properties = (jsonSchema.properties ?? {}) as Record<
    string,
    JsonObject
  >;
  const required = new Set((jsonSchema.required ?? []) as string[]);

  return Object.entries(properties).map(([name, schema]) => ({
    name,
    in: "query" as const,
    required: required.has(name),
    schema,
  }));
};

export const jsonBody = (
  schemaName: string,
  options: { required?: boolean; description?: string } = {},
): JsonObject => ({
  required: options.required ?? true,
  ...(options.description ? { description: options.description } : {}),
  content: {
    "application/json": { schema: schemaRef(schemaName) },
  },
});

/* ────────────────────────────────────────────────────────────────────────────
 * Respuestas
 * ──────────────────────────────────────────────────────────────────────────── */

/** Toda respuesta lleva `x-correlation-id` (correlation-id.middleware.ts). */
export const correlationHeader = {
  "x-correlation-id": ref("headers", "CorrelationId"),
};

export const SESSION_COOKIES_HEADER: JsonObject = {
  description:
    `Dos cabeceras Set-Cookie httpOnly: ${code(ACCESS_COOKIE)} (Path=/api/v1, ` +
    "vida = JWT_ACCESS_EXPIRES_IN, 15 min por defecto) y " +
    `${code(REFRESH_COOKIE)} (Path=/api/v1/auth, vida = JWT_REFRESH_EXPIRES_IN, ` +
    "7 días por defecto). En producción llevan Secure y SameSite=None; fuera " +
    "de producción, SameSite=Lax sin Secure.",
  schema: { type: "string" },
};

export const CLEARED_COOKIES_HEADER: JsonObject = {
  description:
    `Expira ${code(ACCESS_COOKIE)} (Path=/api/v1) y ${code(REFRESH_COOKIE)} ` +
    "(Path=/api/v1/auth) con los mismos atributos con que se emitieron.",
  schema: { type: "string" },
};

/** Sobre de éxito `{ success, data, message }` (shared/http/responses.ts). */
const successEnvelope = (data: JsonObject, message: string): JsonObject => ({
  type: "object",
  required: ["success", "data", "message"],
  properties: {
    success: { type: "boolean", const: true },
    data,
    message: { type: "string", examples: [message] },
  },
});

/** Éxito con cuerpo JSON. `data = null` documenta `{ "data": null }`. */
export const jsonSuccess = (
  description: string,
  data: string | null,
  message: string,
  headers: JsonObject = {},
): JsonObject => ({
  description,
  headers: { ...correlationHeader, ...headers },
  content: {
    "application/json": {
      schema: successEnvelope(
        data === null ? { type: "null" } : schemaRef(data),
        message,
      ),
    },
  },
});

/** Éxito sin cuerpo (204). */
export const emptySuccess = (
  description: string,
  headers: JsonObject = {},
): JsonObject => ({
  description,
  headers: { ...correlationHeader, ...headers },
});

/** Respuesta de error con el cuerpo `ErrorBody`. */
export const errorResponse = (description: string): JsonObject => ({
  description,
  headers: { ...correlationHeader },
  content: {
    "application/json": { schema: schemaRef("ErrorBody") },
  },
});

const sharedResponse = (name: string) => ref("responses", name);

/* ────────────────────────────────────────────────────────────────────────────
 * Acceso, roles, CSRF y límites de tasa
 * ──────────────────────────────────────────────────────────────────────────── */

type Access =
  | { kind: "public" }
  | { kind: "refresh" }
  | { kind: "session"; roles: readonly RoleName[]; note?: string };

export const publicAccess: Access = { kind: "public" };

export const refreshAccess: Access = { kind: "refresh" };

export const sessionAccess = (
  roles: readonly RoleName[] = ROLE_NAMES,
  note?: string,
): Access => ({ kind: "session", roles, ...(note ? { note } : {}) });

type RateLimit =
  | { kind: "none" }
  | { kind: "env"; multiplier: number }
  | { kind: "perMinute"; limit: number };

export const noRateLimit: RateLimit = { kind: "none" };

export const envRateLimit = (multiplier = 1): RateLimit => ({
  kind: "env",
  multiplier,
});

export const perMinute = (limit: number): RateLimit => ({
  kind: "perMinute",
  limit,
});

function accessText(access: Access): string {
  switch (access.kind) {
    case "public":
      return "pública, no requiere sesión.";
    case "refresh":
      return (
        "no requiere sesión de acceso; exige un refresh token (cookie " +
        `${code(REFRESH_COOKIE)} o campo ${code("refreshToken")} del cuerpo).`
      );
    case "session": {
      const who =
        access.roles.length === ROLE_NAMES.length
          ? "cualquier rol autenticado"
          : `solo ${codeList(access.roles)}`;
      const note = access.note ? ` (${access.note})` : "";
      return `sesión por cookie ${code(ACCESS_COOKIE)}; ${who}${note}.`;
    }
  }
}

function rateLimitText(limit: RateLimit): string {
  const exceeded = "al superarlo, 429 con `Retry-After`.";

  switch (limit.kind) {
    case "none":
      return "esta ruta no tiene límite propio.";
    case "perMinute":
      return `${limit.limit} solicitudes por minuto por IP; ${exceeded}`;
    case "env": {
      const maxByDefault = DEFAULT_RATE_LIMIT_MAX_ATTEMPTS * limit.multiplier;
      const attempts =
        limit.multiplier === 1
          ? code("RATE_LIMIT_MAX_ATTEMPTS")
          : `${code("RATE_LIMIT_MAX_ATTEMPTS")} × ${limit.multiplier}`;
      return (
        `${attempts} solicitudes por IP en cada ventana de ` +
        `${code("RATE_LIMIT_WINDOW_MS")} (por defecto ${maxByDefault} cada ` +
        `${DEFAULT_RATE_LIMIT_WINDOW_MINUTES} minutos); ${exceeded}`
      );
    }
  }
}

const securityFor = (access: Access): JsonObject[] => {
  switch (access.kind) {
    case "public":
      return [];
    case "refresh":
      // El refresh token también puede viajar en el cuerpo: la cookie es una
      // alternativa, no un requisito (`{}` = seguridad opcional).
      return [{ refreshCookie: [] }, {}];
    case "session":
      return [{ sessionCookie: [] }];
  }
};

const rolesFor = (access: Access): readonly RoleName[] =>
  access.kind === "session" ? access.roles : ROLE_NAMES;

/** `apps/api/src/shared/http/csrf.guard.ts`. */
const CSRF_TEXT =
  "método mutante: exige `X-Requested-With: XMLHttpRequest` y, si la petición " +
  "trae `Origin` (o `Referer`), que ese origen esté en `CORS_ORIGIN`; si no, " +
  "403 `FORBIDDEN` (regla completa en el parámetro `X-Requested-With`).";

const CSRF_CAUSE =
  `${code("FORBIDDEN")}: protección CSRF (falta ` +
  "`X-Requested-With: XMLHttpRequest` o el `Origin`/`Referer` no está en " +
  "`CORS_ORIGIN`)";

const UNVERIFIED_SESSION_CAUSE =
  `${code("EMAIL_NOT_VERIFIED")}: la cuenta de la sesión no tiene el correo ` +
  "verificado";

const forbiddenDescription = (causes: readonly string[]): string =>
  "Acceso denegado. Causas posibles: " +
  causes.map((cause, index) => `(${index + 1}) ${cause}`).join("; ") +
  ".";

/* ────────────────────────────────────────────────────────────────────────────
 * Operaciones
 * ──────────────────────────────────────────────────────────────────────────── */

interface OperationInput {
  operationId: string;
  tag: Tag;
  summary: string;
  /** Comportamiento propio de la operación; acceso, CSRF y límite se agregan solos. */
  description: string;
  access: Access;
  rateLimit: RateLimit;
  /** Parámetro de ruta `{id}` (UUID v4): activa el 400 por UUID inválido. */
  pathParameter?: "PlotId" | "ProductId" | "UserId";
  /** Parámetros de query (desde Zod): activan el 422. */
  queryParameters?: JsonObject[];
  /** Cuerpo JSON: activa 400 (JSON malformado), 413 y 422. */
  requestBody?: JsonObject;
  /**
   * Respuestas propias: éxito y errores específicos (401 de credenciales, 404,
   * 409...). Prevalecen sobre las transversales con el mismo código.
   */
  responses: Record<string, JsonObject>;
  /** Causas propias del 403, además de CSRF y EMAIL_NOT_VERIFIED de sesión. */
  forbidden?: readonly string[];
}

function describeOperation(input: OperationInput, mutating: boolean): string {
  return [
    input.description,
    "",
    `- **Acceso:** ${accessText(input.access)}`,
    ...(mutating ? [`- **CSRF:** ${CSRF_TEXT}`] : []),
    `- **Límite de tasa:** ${rateLimitText(input.rateLimit)}`,
  ].join("\n");
}

export function operation(
  method: HttpMethod,
  input: OperationInput,
): JsonObject {
  const mutating = method !== "get";
  const hasBody = input.requestBody !== undefined;
  const hasQuery = (input.queryParameters?.length ?? 0) > 0;
  const isSession = input.access.kind === "session";

  const forbiddenCauses = [
    ...(mutating ? [CSRF_CAUSE] : []),
    ...(isSession ? [UNVERIFIED_SESSION_CAUSE] : []),
    ...(input.forbidden ?? []),
  ];

  // 400 lo produce el framework antes del esquema Zod: JSON que no se puede
  // analizar y `ParseUUIDPipe` sobre el parámetro `{id}`.
  const badRequest = hasBody
    ? input.pathParameter
      ? "BadRequestBodyOrPath"
      : "BadRequestBody"
    : input.pathParameter
      ? "BadRequestPath"
      : undefined;

  const transversal: Record<string, JsonObject> = {
    ...(badRequest ? { "400": sharedResponse(badRequest) } : {}),
    ...(isSession ? { "401": sharedResponse("Unauthenticated") } : {}),
    ...(forbiddenCauses.length > 0
      ? { "403": errorResponse(forbiddenDescription(forbiddenCauses)) }
      : {}),
    ...(hasBody ? { "413": sharedResponse("PayloadTooLarge") } : {}),
    ...(hasBody || hasQuery
      ? { "422": sharedResponse("ValidationFailed") }
      : {}),
    ...(input.rateLimit.kind !== "none"
      ? { "429": sharedResponse("RateLimited") }
      : {}),
    "500": sharedResponse("InternalError"),
    "503": sharedResponse("ServiceUnavailable"),
  };

  const parameters = [
    ...(input.pathParameter ? [ref("parameters", input.pathParameter)] : []),
    ...(input.queryParameters ?? []),
    ...(mutating ? [ref("parameters", "XRequestedWith")] : []),
  ];

  return {
    tags: [input.tag],
    operationId: input.operationId,
    summary: input.summary,
    description: describeOperation(input, mutating),
    ...(parameters.length > 0 ? { parameters } : {}),
    ...(input.requestBody ? { requestBody: input.requestBody } : {}),
    security: securityFor(input.access),
    "x-roles": rolesFor(input.access),
    responses: {
      ...transversal,
      ...withRateLimitHeaders(input.responses, input.rateLimit),
    },
  };
}

/** `@nestjs/throttler` agrega estas cabeceras a toda respuesta aceptada. */
const RATE_LIMIT_HEADERS = {
  "X-RateLimit-Limit": ref("headers", "RateLimitLimit"),
  "X-RateLimit-Remaining": ref("headers", "RateLimitRemaining"),
  "X-RateLimit-Reset": ref("headers", "RateLimitReset"),
};

function withRateLimitHeaders(
  responses: Record<string, JsonObject>,
  rateLimit: RateLimit,
): Record<string, JsonObject> {
  if (rateLimit.kind === "none") {
    return responses;
  }

  return Object.fromEntries(
    Object.entries(responses).map(([status, response]) => [
      status,
      status.startsWith("2")
        ? {
            ...response,
            headers: {
              ...(response.headers as JsonObject),
              ...RATE_LIMIT_HEADERS,
            },
          }
        : response,
    ]),
  );
}

export type PathItems = OpenApiDocument["paths"];
