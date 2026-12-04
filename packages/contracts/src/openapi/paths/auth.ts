/**
 * Rutas de autenticación y sesión del contrato OpenAPI.
 */
import { SELF_REGISTRABLE_ROLE_NAMES } from "../../authSchemas";
import {
  ACCESS_COOKIE,
  CLEARED_COOKIES_HEADER,
  REFRESH_COOKIE,
  SESSION_COOKIES_HEADER,
  code,
  codeList,
  emptySuccess,
  envRateLimit,
  errorResponse,
  jsonBody,
  jsonSuccess,
  operation,
  publicAccess,
  refreshAccess,
} from "../support";
import type { PathItems } from "../support";

export function authPaths(): PathItems {
  const selfRegistrableRoles = codeList(SELF_REGISTRABLE_ROLE_NAMES);

  return {
    "/auth/register": {
      post: operation("post", {
        operationId: "authRegister",
        tag: "Auth",
        summary:
          "Registra un nuevo usuario (productor, comprador o transportista)",
        description:
          "Crea la cuenta en estado `ACTIVO` con el correo sin verificar. " +
          "No emite sesión: la respuesta no trae cookies; hay que verificar " +
          "el correo (`authVerifyEmail`) y luego iniciar sesión " +
          "(`authLogin`). El correo con el enlace de verificación se envía " +
          "en segundo plano (un fallo del envío no cambia el 201). " +
          `\`rol\` admite solo ${selfRegistrableRoles}; \`administrador\` se ` +
          "rechaza con 422. Cada rol exige su bloque (`finca`, `empresa` o " +
          "`transportista`; 422 si falta).",
        access: publicAccess,
        rateLimit: envRateLimit(),
        requestBody: jsonBody("RegisterRequestBody"),
        responses: {
          "201": jsonSuccess(
            "Usuario creado, sin sesión (no se emiten cookies). Revisa el correo para verificar la cuenta.",
            "AuthUserData",
            "Registro exitoso. Revisa tu correo para verificar la cuenta.",
          ),
          "409": errorResponse(
            "Conflicto de unicidad. `error.code`: `EMAIL_ALREADY_EXISTS`, " +
              "`DOCUMENT_ALREADY_EXISTS`, `PHONE_ALREADY_EXISTS`, " +
              "`NIT_ALREADY_EXISTS` (empresa), `CONFLICT` (placa del " +
              "transportista) o `USER_ALREADY_EXISTS` (violación de " +
              "unicidad no identificada).",
          ),
          "422": errorResponse(
            "`VALIDATION_ERROR`: esquema inválido (`error.details`), " +
              "contraseña sin letra y número, `aceptaTratamientoDatos` en " +
              "`false` o falta el bloque del rol. `ROLE_NOT_FOUND`: el rol " +
              "no existe en la base de datos.",
          ),
        },
      }),
    },
    "/auth/login": {
      post: operation("post", {
        operationId: "authLogin",
        tag: "Auth",
        summary:
          "Autentica un usuario; la sesión se entrega en cookies httpOnly",
        description:
          "Autentica con correo y contraseña. Solo las cuentas `ACTIVO` con " +
          "el correo verificado obtienen sesión. Correo inexistente, cuenta " +
          "`INACTIVO`/`SUSPENDIDO` y contraseña incorrecta devuelven el " +
          "mismo 401 `INVALID_CREDENTIALS`; con la contraseña correcta y el " +
          "correo sin verificar devuelve 403 `EMAIL_NOT_VERIFIED`. La " +
          `sesión viaja solo en las cookies ${code(ACCESS_COOKIE)} y ` +
          `${code(REFRESH_COOKIE)}; el cuerpo trae únicamente \`usuario\`.`,
        access: publicAccess,
        rateLimit: envRateLimit(),
        requestBody: jsonBody("LoginRequestBody"),
        forbidden: [
          `${code("EMAIL_NOT_VERIFIED")}: credenciales correctas pero el correo no está verificado`,
        ],
        responses: {
          "200": jsonSuccess(
            "Sesión creada; cookies httpOnly emitidas.",
            "AuthUserData",
            "Inicio de sesión exitoso",
            { "Set-Cookie": SESSION_COOKIES_HEADER },
          ),
          "401": errorResponse(
            "`INVALID_CREDENTIALS`: correo inexistente, cuenta no `ACTIVO` " +
              "(`INACTIVO` o `SUSPENDIDO`) o contraseña incorrecta; las " +
              "tres causas responden igual.",
          ),
        },
      }),
    },
    "/auth/refresh": {
      post: operation("post", {
        operationId: "authRefresh",
        tag: "Auth",
        summary: "Renueva la sesión con el refresh token (cookie o cuerpo)",
        description:
          "Rota el par de tokens. El refresh token se toma del campo " +
          "`refreshToken` del cuerpo (tiene prioridad) o, si el cuerpo no " +
          `lo trae, de la cookie ${code(REFRESH_COOKIE)}; el navegador envía ` +
          "la cookie solo, por eso el cuerpo es opcional. El token anterior " +
          "queda rotado: presentar de nuevo un token rotado o revocado " +
          "revoca toda su familia y responde 401. Sin token por ninguna vía " +
          "responde 422. La respuesta es igual a la de `authLogin` y " +
          "reemite ambas cookies.",
        access: refreshAccess,
        rateLimit: envRateLimit(10),
        requestBody: jsonBody("RefreshRequestBody", {
          required: false,
          description:
            "Opcional: el refresh token también puede viajar en la cookie " +
            `${code(REFRESH_COOKIE)}.`,
        }),
        forbidden: [
          `${code("EMAIL_NOT_VERIFIED")}: la cuenta del token no tiene el correo verificado`,
        ],
        responses: {
          "200": jsonSuccess(
            "Sesión renovada; cookies httpOnly rotadas.",
            "AuthUserData",
            "Token renovado",
            { "Set-Cookie": SESSION_COOKIES_HEADER },
          ),
          "401": errorResponse(
            "`TOKEN_INVALID`: token desconocido, con firma, tipo o " +
              "expiración inválidos, ya rotado o revocado (revoca toda la " +
              "familia), expirado, o de una cuenta no `ACTIVO`.",
          ),
        },
      }),
    },
    "/auth/logout": {
      post: operation("post", {
        operationId: "authLogout",
        tag: "Auth",
        summary: "Revoca la sesión y limpia las cookies",
        description:
          "Revoca el refresh token recibido (campo `refreshToken` del " +
          `cuerpo o cookie ${code(REFRESH_COOKIE)}) y expira ambas cookies. ` +
          "Es idempotente: con un token presente responde 204 aunque el " +
          "token sea inválido, esté expirado o ya revocado. Sin token por " +
          "ninguna vía responde 422.",
        access: refreshAccess,
        rateLimit: envRateLimit(),
        requestBody: jsonBody("LogoutRequestBody", {
          required: false,
          description:
            "Opcional: el refresh token también puede viajar en la cookie " +
            `${code(REFRESH_COOKIE)}.`,
        }),
        responses: {
          "204": emptySuccess("Sesión revocada; cookies expiradas.", {
            "Set-Cookie": CLEARED_COOKIES_HEADER,
          }),
        },
      }),
    },
    "/auth/forgot-password": {
      post: operation("post", {
        operationId: "authForgotPassword",
        tag: "Auth",
        summary: "Envía un correo con el enlace de recuperación",
        description:
          "Responde siempre 202 con un mensaje neutro, exista o no el " +
          "correo. Solo las cuentas `ACTIVO` reciben el correo, con un " +
          "enfriamiento de 5 minutos por cuenta (una solicitud dentro de " +
          "ese plazo responde 202 sin enviar otro correo). El enlace es " +
          "`<APP_BASE_URL>/?resetToken=<token>`, de un solo uso y válido " +
          "30 minutos. El correo sale por SMTP o, sin `SMTP_HOST`, se " +
          "escribe como archivo en `MAIL_DIR`.",
        access: publicAccess,
        rateLimit: envRateLimit(),
        requestBody: jsonBody("ForgotPasswordRequestBody"),
        responses: {
          "202": jsonSuccess(
            "Respuesta neutra; no revela si el correo existe.",
            null,
            "Si el correo está registrado, recibirás instrucciones para restablecer tu contraseña",
          ),
        },
      }),
    },
    "/auth/reset-password": {
      post: operation("post", {
        operationId: "authResetPassword",
        tag: "Auth",
        summary: "Restablece la contraseña con un token de recuperación",
        description:
          "Cambia la contraseña con el `token` del enlace de recuperación. " +
          "El token es de un solo uso; inválido, expirado, usado o de una " +
          "cuenta no `ACTIVO` responde 401 `TOKEN_INVALID`. La nueva " +
          "contraseña debe cumplir la política (ver el campo `password`); " +
          "si no la cumple responde 422 sin consumir el token. Al terminar " +
          "revoca todos los refresh tokens del usuario.",
        access: publicAccess,
        rateLimit: envRateLimit(),
        requestBody: jsonBody("ResetPasswordRequestBody"),
        responses: {
          "200": jsonSuccess(
            "Contraseña actualizada correctamente; las sesiones previas quedan revocadas.",
            null,
            "Contraseña actualizada correctamente",
          ),
          "401": errorResponse(
            "`TOKEN_INVALID`: token de recuperación inválido, expirado, " +
              "ya usado o de una cuenta no `ACTIVO`.",
          ),
        },
      }),
    },
    "/auth/verify-email": {
      post: operation("post", {
        operationId: "authVerifyEmail",
        tag: "Auth",
        summary: "Verifica el correo con el token del enlace",
        description:
          "Verifica el correo con el `token` del enlace " +
          "`<APP_BASE_URL>/?verifyToken=<token>`. El token es de un solo " +
          "uso y vale 24 horas; inválido, expirado, usado o de una cuenta " +
          "no `ACTIVO` responde 401 `TOKEN_INVALID`. Tras verificar, la " +
          "cuenta ya puede iniciar sesión.",
        access: publicAccess,
        rateLimit: envRateLimit(),
        requestBody: jsonBody("VerifyEmailRequestBody"),
        responses: {
          "200": jsonSuccess(
            "Correo verificado correctamente.",
            null,
            "Correo verificado correctamente",
          ),
          "401": errorResponse(
            "`TOKEN_INVALID`: token de verificación inválido, expirado, " +
              "ya usado o de una cuenta no `ACTIVO`.",
          ),
        },
      }),
    },
    "/auth/resend-verification": {
      post: operation("post", {
        operationId: "authResendVerification",
        tag: "Auth",
        summary: "Reenvía el correo de verificación",
        description:
          "Responde siempre 202 con un mensaje neutro. Solo envía si la " +
          "cuenta existe, está `ACTIVO` y sin verificar. Hay un " +
          "enfriamiento de 60 segundos por cuenta (el registro cuenta como " +
          "primer envío) y cada envío invalida los enlaces anteriores.",
        access: publicAccess,
        rateLimit: envRateLimit(),
        requestBody: jsonBody("ResendVerificationRequestBody"),
        responses: {
          "202": jsonSuccess(
            "Respuesta neutra; no revela si el correo existe.",
            null,
            "Si el correo está registrado y sin verificar, recibirás un nuevo enlace de verificación",
          ),
        },
      }),
    },
  };
}
