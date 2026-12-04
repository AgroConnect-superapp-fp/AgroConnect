/**
 * Componentes reutilizables del documento OpenAPI: respuestas compartidas, parámetros, cabeceras,
 * esquemas de seguridad y los esquemas generados desde Zod.
 */
import {
  adminUserListSchema,
  adminUserSchema,
  adminUsersQuerySchema,
  updateUserRoleSchema,
  updateUserStatusSchema,
} from "../adminUserSchemas";
import {
  SELF_REGISTRABLE_ROLE_NAMES,
  forgotPasswordSchema,
  loginSchema,
  logoutSchema,
  refreshSchema,
  registerSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  verifyEmailSchema,
} from "../authSchemas";
import {
  createPlotSchema,
  listMyPlotsQuerySchema,
  nearbyPlotListSchema,
  nearbyPlotsQuerySchema,
  plotListSchema,
  plotSchema,
  updatePlotSchema,
} from "../plotSchemas";
import {
  productSchema,
  productsQuerySchema,
  publishProductSchema,
  updateProductImagesSchema,
  updateProductModerationSchema,
} from "../productSchemas";
import {
  profileSnapshotSchema,
  profileUpdateSchema,
  publicUserProfileSchema,
} from "../profileSchemas";
import { uploadSignatureSchema } from "../uploadSchemas";
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  code,
  codeList,
  correlationHeader,
  describeProperties,
  errorResponse,
  ref,
  schemaRef,
  toJsonSchema,
  withDescription,
  withOptionalProperty,
} from "./support";
import type { JsonObject, OpenApiDocument } from "./support";

/**
 * Errores transversales: los comparten varias operaciones y se resuelven con
 * `$ref`. Los códigos específicos de cada operación (401 de credenciales, 403,
 * 404, 409...) se declaran en la propia operación.
 */
const SHARED_RESPONSES: Record<string, JsonObject> = {
  BadRequestBody: errorResponse(
    `${code("BAD_REQUEST")}: el cuerpo no es JSON válido. \`error.message\` ` +
      "trae el mensaje del analizador (p. ej. «Unexpected end of JSON input»).",
  ),
  BadRequestPath: errorResponse(
    `${code("BAD_REQUEST")}: el parámetro de ruta \`id\` no es un UUID v4 ` +
      "(mensaje «Validation failed (uuid v 4 is expected)»).",
  ),
  BadRequestBodyOrPath: errorResponse(
    `${code("BAD_REQUEST")}: el cuerpo no es JSON válido (\`error.message\` ` +
      "trae el mensaje del analizador) o el parámetro de ruta `id` no es un " +
      "UUID v4 (mensaje «Validation failed (uuid v 4 is expected)»).",
  ),
  Unauthenticated: errorResponse(
    `${code("TOKEN_INVALID")}: falta la cookie ${code(ACCESS_COOKIE)}, expiró, ` +
      "su firma, emisor o audiencia no son válidos, la cuenta ya no está " +
      "`ACTIVO` o su rol cambió desde que se emitió el token.",
  ),
  PayloadTooLarge: errorResponse(
    `${code("PAYLOAD_TOO_LARGE")}: el cuerpo JSON supera el límite de 32 kb.`,
  ),
  ValidationFailed: errorResponse(
    `${code("VALIDATION_ERROR")}: el cuerpo o la query incumplen el esquema ` +
      "o una regla de negocio. `error.details` trae un elemento " +
      "`campo: mensaje` por regla incumplida.",
  ),
  RateLimited: {
    ...errorResponse(
      `${code("RATE_LIMITED")}: se superó el límite de tasa de la ruta ` +
        "(contador por IP y por ruta). El bloqueo dura lo que indica " +
        "`Retry-After`. Ver la descripción de la operación.",
    ),
    headers: {
      ...correlationHeader,
      "Retry-After": ref("headers", "RetryAfter"),
    },
  },
  InternalError: errorResponse(
    `${code("INTERNAL_ERROR")}: error no controlado. El cuerpo nunca expone ` +
      "trazas ni detalles internos; usa `correlationId` para buscarlo en el log.",
  ),
  ServiceUnavailable: errorResponse(
    `${code("SERVICE_UNAVAILABLE")}: la base de datos no está disponible. ` +
      "El cuerpo no incluye detalles internos.",
  ),
};

/* ────────────────────────────────────────────────────────────────────────────
 * Componentes de esquema propios del documento
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Cuerpo de error del filtro global
 * (`apps/api/src/shared/errors/all-exceptions.filter.ts`, interfaz `ErrorBody`).
 * `correlationId` es opcional por tipo en el filtro; en ejecución siempre lo
 * asigna el middleware de correlación.
 */
const ERROR_BODY_SCHEMA: JsonObject = {
  type: "object",
  description:
    "Cuerpo de toda respuesta de error. Nunca incluye trazas ni detalles internos.",
  required: ["success", "error"],
  properties: {
    success: { type: "boolean", const: false },
    error: {
      type: "object",
      required: ["code", "message"],
      properties: {
        code: {
          type: "string",
          description:
            "Código estable para pruebas automáticas. Valores posibles " +
            "(`ErrorCode`): VALIDATION_ERROR, EMAIL_ALREADY_EXISTS, " +
            "DOCUMENT_ALREADY_EXISTS, PHONE_ALREADY_EXISTS, " +
            "NIT_ALREADY_EXISTS, ROLE_NOT_FOUND, ROLE_NOT_ALLOWED, " +
            "USER_ALREADY_EXISTS, INVALID_CREDENTIALS, EMAIL_NOT_VERIFIED, " +
            "TOKEN_INVALID, RATE_LIMITED, SERVICE_UNAVAILABLE, NOT_FOUND, " +
            "BAD_REQUEST, PAYLOAD_TOO_LARGE, UNAUTHORIZED, FORBIDDEN, " +
            "CONFLICT, INTERNAL_ERROR.",
        },
        message: {
          type: "string",
          description:
            "Mensaje en español apto para mostrar al usuario. En errores 5xx " +
            "es siempre genérico.",
        },
        details: {
          type: "array",
          items: { type: "string" },
          description:
            "Solo cuando hay detalle por campo (422 `VALIDATION_ERROR`): un " +
            "elemento `campo: mensaje` por regla incumplida.",
        },
      },
    },
    correlationId: {
      type: "string",
      description:
        "Identificador de la petición; coincide con la cabecera " +
        "`x-correlation-id` y con el log del servidor.",
    },
  },
  examples: [
    {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "Datos incompletos o inválidos",
        details: ["correo: El correo no tiene un formato válido"],
      },
      correlationId: "3f2b8c0e-6f0a-4c1e-9a53-2d0e1f7b8a41",
    },
  ],
};

const PASSWORD_POLICY =
  "Contraseña en texto plano. Política del dominio (`Password.create`): entre " +
  "8 y 72 caracteres, con al menos una letra (A-Z, a-z, vocales con tilde, ü " +
  "o ñ) y al menos un dígito. El esquema solo comprueba la longitud (8 a 72); " +
  "la regla de letra y dígito la aplica el caso de uso y responde 422 " +
  "`VALIDATION_ERROR` («La contraseña debe incluir letras y números»).";

const REFRESH_TOKEN_OPTIONAL =
  `Refresh token. Es opcional: si se omite, el servidor usa la cookie ` +
  `${code(REFRESH_COOKIE)} (SessionTokenInterceptor). Si llega por ambas ` +
  "vías, prevalece el del cuerpo. Sin token por ninguna vía responde 422 " +
  "`VALIDATION_ERROR`.";

/** `data` de registro, login y refresh: solo `usuario`, nunca tokens. */
const AUTH_USER_DATA_SCHEMA: JsonObject = {
  type: "object",
  description:
    "Contenido de `data` en registro, login y refresh. Los tokens no viajan " +
    "en el cuerpo: solo en cookies httpOnly.",
  required: ["usuario"],
  properties: { usuario: schemaRef("PublicUserProfile") },
  additionalProperties: false,
};

const publicUserProfileJsonSchema = (): JsonObject =>
  describeProperties(
    withDescription(
      toJsonSchema(publicUserProfileSchema),
      "Proyección pública del usuario (`User.toPublicProfile`): no incluye " +
        "hash de contraseña, documento ni celular.",
    ),
    {
      id: "Identificador (UUID) del usuario.",
      rol: "Rol canónico del usuario.",
      estado:
        "Estado de la cuenta. Solo `ACTIVO` puede iniciar sesión y usar la API.",
      verificado: "`true` cuando el correo ya fue verificado.",
      fechaRegistro: "Fecha de alta en formato ISO 8601 (UTC).",
    },
  );

/** `ProfileSnapshot` reutiliza el componente `PublicUserProfile` en `usuario`. */
const profileSnapshotJsonSchema = (): JsonObject => {
  const schema = toJsonSchema(profileSnapshotSchema);
  const properties = (schema.properties ?? {}) as Record<string, unknown>;

  return {
    ...schema,
    properties: { ...properties, usuario: schemaRef("PublicUserProfile") },
  };
};

export function buildComponents(): OpenApiDocument["components"] {
  return {
    schemas: {
      ErrorBody: ERROR_BODY_SCHEMA,
      PublicUserProfile: publicUserProfileJsonSchema(),
      AuthUserData: AUTH_USER_DATA_SCHEMA,
      RegisterRequestBody: describeProperties(toJsonSchema(registerSchema), {
        password: PASSWORD_POLICY,
        rol:
          `Rol solicitado. Solo ${codeList(SELF_REGISTRABLE_ROLE_NAMES)}; ` +
          "`administrador` no se acepta (422).",
        finca:
          "Datos de la finca. Obligatorio si `rol` es `productor` (422 si falta).",
        empresa:
          "Datos de la empresa. Obligatorio si `rol` es `comprador_b2b` (422 si falta).",
        transportista:
          "Datos del vehículo. Obligatorio si `rol` es `transportista` (422 si falta).",
        aceptaTratamientoDatos:
          "Debe ser `true` (autorización de tratamiento de datos, Ley 1581 de 2012); con `false` responde 422.",
      }),
      LoginRequestBody: describeProperties(toJsonSchema(loginSchema), {
        password:
          "Contraseña de la cuenta. El login no aplica la política de contraseñas; solo exige que no esté vacía.",
      }),
      RefreshRequestBody: withOptionalProperty(
        toJsonSchema(refreshSchema),
        "refreshToken",
        REFRESH_TOKEN_OPTIONAL,
      ),
      LogoutRequestBody: withOptionalProperty(
        toJsonSchema(logoutSchema),
        "refreshToken",
        REFRESH_TOKEN_OPTIONAL,
      ),
      ForgotPasswordRequestBody: toJsonSchema(forgotPasswordSchema),
      ResetPasswordRequestBody: describeProperties(
        toJsonSchema(resetPasswordSchema),
        {
          token: "Token del enlace de recuperación (`resetToken` de la URL).",
          password: PASSWORD_POLICY,
        },
      ),
      VerifyEmailRequestBody: describeProperties(
        toJsonSchema(verifyEmailSchema),
        {
          token: "Token del enlace de verificación (`verifyToken` de la URL).",
        },
      ),
      ResendVerificationRequestBody: toJsonSchema(resendVerificationSchema),
      NearbyPlotsQuery: toJsonSchema(nearbyPlotsQuerySchema, {
        io: "input",
      }),
      ListMyPlotsQuery: toJsonSchema(listMyPlotsQuerySchema, {
        io: "input",
      }),
      NearbyPlotList: toJsonSchema(nearbyPlotListSchema),
      CreatePlotRequestBody: toJsonSchema(createPlotSchema),
      UpdatePlotRequestBody: toJsonSchema(updatePlotSchema),
      Plot: toJsonSchema(plotSchema),
      PlotList: toJsonSchema(plotListSchema),
      ProductsQuery: toJsonSchema(productsQuerySchema, { io: "input" }),
      Product: toJsonSchema(productSchema),
      ProfileUpdateRequestBody: withDescription(
        toJsonSchema(profileUpdateSchema),
        "Exactamente un bloque (`productor`, `empresa` o `transportista`), " +
          "el que corresponde al rol de la sesión, con al menos un campo.",
      ),
      ProfileSnapshot: profileSnapshotJsonSchema(),
      PublishProductRequestBody: toJsonSchema(publishProductSchema),
      UpdateProductImagesRequestBody: toJsonSchema(updateProductImagesSchema),
      UpdateProductModerationRequestBody: toJsonSchema(
        updateProductModerationSchema,
      ),
      UploadSignature: toJsonSchema(uploadSignatureSchema),
      AdminUser: toJsonSchema(adminUserSchema),
      AdminUserList: toJsonSchema(adminUserListSchema),
      AdminUsersQuery: toJsonSchema(adminUsersQuerySchema, {
        io: "input",
      }),
      UpdateUserStatusRequestBody: toJsonSchema(updateUserStatusSchema),
      UpdateUserRoleRequestBody: toJsonSchema(updateUserRoleSchema),
      ProductList: {
        type: "array",
        items: schemaRef("Product"),
      },
    },
    responses: SHARED_RESPONSES,
    parameters: {
      XRequestedWith: {
        name: "X-Requested-With",
        in: "header",
        required: true,
        description:
          "Obligatoria en todo método mutante (POST, PUT, PATCH, DELETE): " +
          "valor exacto `XMLHttpRequest`; si falta, 403 `FORBIDDEN`. " +
          "Regla de origen (CsrfGuard): si la petición trae `Origin` (o, en " +
          "su defecto, `Referer`), ese origen debe estar en `CORS_ORIGIN`; si " +
          "no, 403 `FORBIDDEN`. Sin `Origin` ni `Referer` (clientes que no " +
          "son navegador) solo se exige la cabecera. GET, HEAD y OPTIONS no " +
          "están sujetos a esta regla.",
        schema: { type: "string", enum: ["XMLHttpRequest"] },
      },
      PlotId: {
        name: "id",
        in: "path",
        required: true,
        description: "Identificador (UUID v4) de la parcela.",
        schema: { type: "string", format: "uuid" },
      },
      ProductId: {
        name: "id",
        in: "path",
        required: true,
        description: "Identificador (UUID v4) del producto.",
        schema: { type: "string", format: "uuid" },
      },
      UserId: {
        name: "id",
        in: "path",
        required: true,
        description: "Identificador (UUID v4) del usuario.",
        schema: { type: "string", format: "uuid" },
      },
    },
    headers: {
      CorrelationId: {
        description:
          "Identificador de la petición: el valor enviado por el cliente en " +
          "`x-correlation-id` si cumple `^[A-Za-z0-9._-]{1,64}$`; si no, un " +
          "UUID generado por el servidor. Coincide con `correlationId` del " +
          "cuerpo de error y con el log.",
        schema: { type: "string" },
      },
      RateLimitLimit: {
        description:
          "Solicitudes permitidas a esta ruta en cada ventana. Los " +
          "navegadores no pueden leerla entre sitios (CORS solo expone " +
          "`x-correlation-id`).",
        schema: { type: "integer" },
      },
      RateLimitRemaining: {
        description: "Solicitudes que quedan antes del bloqueo de la ruta.",
        schema: { type: "integer" },
      },
      RateLimitReset: {
        description: "Segundos hasta que vence el contador actual de la ruta.",
        schema: { type: "integer" },
      },
      RetryAfter: {
        description:
          "Segundos hasta que termina el bloqueo de la ruta (solo en 429).",
        schema: { type: "integer" },
      },
    },
    securitySchemes: {
      sessionCookie: {
        type: "apiKey",
        in: "cookie",
        name: ACCESS_COOKIE,
        description:
          `Cookie httpOnly ${code(ACCESS_COOKIE)} (JWT de acceso; 15 min ` +
          "por defecto, `JWT_ACCESS_EXPIRES_IN`) emitida por `authLogin` y " +
          "`authRefresh`. Path=/api/v1. El navegador la envía sola " +
          "(`credentials: include`) y JavaScript no puede leerla. El " +
          "servidor solo lee esta cookie: no acepta la cabecera " +
          "`Authorization`. En cada petición se revalidan el estado y el " +
          "rol de la cuenta.",
      },
      refreshCookie: {
        type: "apiKey",
        in: "cookie",
        name: REFRESH_COOKIE,
        description:
          `Cookie httpOnly ${code(REFRESH_COOKIE)} (JWT de refresco; 7 ` +
          "días por defecto, `JWT_REFRESH_EXPIRES_IN`). Path=/api/v1/auth: " +
          "solo viaja a `/api/v1/auth/*`. Se rota en cada `authRefresh` y " +
          "se revoca con `authLogout`. `authRefresh` y `authLogout` " +
          "aceptan alternativamente el token en el campo `refreshToken` " +
          "del cuerpo.",
      },
    },
  };
}
