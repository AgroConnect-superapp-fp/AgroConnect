/**
 * Rutas de administración de usuarios del contrato OpenAPI.
 */
import { adminUsersQuerySchema } from "../../adminUserSchemas";
import { ROLE_NAMES } from "../../authSchemas";
import {
  ADMIN_ONLY,
  code,
  codeList,
  errorResponse,
  jsonBody,
  jsonSuccess,
  operation,
  perMinute,
  queryParameters,
  sessionAccess,
  toJsonSchema,
} from "../support";
import type { PathItems } from "../support";

export function adminPaths(): PathItems {
  return {
    "/admin/users": {
      get: operation("get", {
        operationId: "adminUsersList",
        tag: "Admin",
        summary: "Lista usuarios con búsqueda y filtros (solo administrador)",
        description:
          "Lista paginada. `search` busca en nombre, correo, documento y " +
          "celular (se normaliza y debe quedar con 2 a 80 caracteres); " +
          "`rol` y `estado` filtran. Devuelve `items`, `total`, `limit` y " +
          "`offset`.",
        access: sessionAccess(ADMIN_ONLY),
        rateLimit: perMinute(60),
        queryParameters: queryParameters(
          toJsonSchema(adminUsersQuerySchema, { io: "input" }),
        ),
        forbidden: [`${code("FORBIDDEN")}: el rol no es \`administrador\``],
        responses: {
          "200": jsonSuccess(
            "Usuarios encontrados con su total y paginación",
            "AdminUserList",
            "Usuarios obtenidos correctamente",
          ),
        },
      }),
    },
    "/admin/users/{id}": {
      get: operation("get", {
        operationId: "adminUsersGet",
        tag: "Admin",
        summary: "Obtiene el detalle administrativo de un usuario",
        description:
          "Detalle administrativo: incluye `documento` y `celular`; nunca " +
          "hash de contraseña ni tokens.",
        access: sessionAccess(ADMIN_ONLY),
        rateLimit: perMinute(60),
        pathParameter: "UserId",
        forbidden: [`${code("FORBIDDEN")}: el rol no es \`administrador\``],
        responses: {
          "200": jsonSuccess(
            "Usuario solicitado",
            "AdminUser",
            "Usuario obtenido correctamente",
          ),
          "404": errorResponse("`NOT_FOUND`: el usuario no existe."),
        },
      }),
    },
    "/admin/users/{id}/status": {
      patch: operation("patch", {
        operationId: "adminUsersUpdateStatus",
        tag: "Admin",
        summary: "Cambia el estado de un usuario (solo administrador)",
        description:
          "Cambia el estado de la cuenta (`ACTIVO`, `INACTIVO` o " +
          "`SUSPENDIDO`). Un administrador no puede cambiar su propio " +
          "estado (409) ni dejar al sistema sin administradores `ACTIVO` " +
          "(409). Al pasar a `INACTIVO` o `SUSPENDIDO` se revocan los " +
          "refresh tokens del usuario y su access token deja de servir en " +
          "la siguiente petición. Repetir el estado actual es idempotente. " +
          "Cada cambio efectivo queda registrado en `audit_events`.",
        access: sessionAccess(ADMIN_ONLY),
        rateLimit: perMinute(30),
        pathParameter: "UserId",
        requestBody: jsonBody("UpdateUserStatusRequestBody"),
        forbidden: [`${code("FORBIDDEN")}: el rol no es \`administrador\``],
        responses: {
          "200": jsonSuccess(
            "Estado actualizado",
            "AdminUser",
            "Estado del usuario actualizado correctamente",
          ),
          "404": errorResponse("`NOT_FOUND`: el usuario no existe."),
          "409": errorResponse(
            "`CONFLICT`: el administrador intenta cambiar su propio estado " +
              "o desactivar/suspender al último administrador `ACTIVO`.",
          ),
        },
      }),
    },
    "/admin/users/{id}/role": {
      patch: operation("patch", {
        operationId: "adminUsersUpdateRole",
        tag: "Admin",
        summary: "Cambia el rol de un usuario (solo administrador)",
        description:
          `\`rol\` debe ser uno de ${codeList(ROLE_NAMES)}; otro valor ` +
          "responde 422 `ROLE_NOT_FOUND`. Un administrador no puede cambiar " +
          "su propio rol (409) ni quitar `administrador` al último " +
          "administrador `ACTIVO` (409). Asignar `productor`, " +
          "`comprador_b2b` o `transportista` exige que el usuario ya tenga " +
          "el perfil correspondiente (409). Un cambio efectivo revoca los " +
          "refresh tokens del usuario; reaplicar el rol actual es " +
          "idempotente. Cada cambio efectivo queda registrado en " +
          "`audit_events`.",
        access: sessionAccess(ADMIN_ONLY),
        rateLimit: perMinute(30),
        pathParameter: "UserId",
        requestBody: jsonBody("UpdateUserRoleRequestBody"),
        forbidden: [`${code("FORBIDDEN")}: el rol no es \`administrador\``],
        responses: {
          "200": jsonSuccess(
            "Rol actualizado",
            "AdminUser",
            "Rol del usuario actualizado correctamente",
          ),
          "404": errorResponse("`NOT_FOUND`: el usuario no existe."),
          "409": errorResponse(
            "`CONFLICT`: cambio del propio rol, último administrador " +
              "`ACTIVO`, o el usuario no tiene el perfil que exige el rol " +
              "destino.",
          ),
          "422": errorResponse(
            "`VALIDATION_ERROR`: cuerpo inválido. `ROLE_NOT_FOUND`: el " +
              "valor de `rol` no es un rol del sistema.",
          ),
        },
      }),
    },
  };
}
