/**
 * Rutas de perfil del usuario del contrato OpenAPI.
 */
import {
  PROFILE_EDITORS,
  code,
  envRateLimit,
  errorResponse,
  jsonBody,
  jsonSuccess,
  noRateLimit,
  operation,
  sessionAccess,
} from "../support";
import type { PathItems } from "../support";

export function profilePaths(): PathItems {
  return {
    "/profile/me": {
      get: operation("get", {
        operationId: "profileGetMe",
        tag: "Profile",
        summary: "Obtiene el perfil del usuario autenticado",
        description:
          "Devuelve `usuario` y, si existen, los bloques `productor`, " +
          "`empresa` o `transportista`. `comprador_b2c` y `administrador` " +
          "no tienen bloque propio.",
        access: sessionAccess(),
        rateLimit: noRateLimit,
        responses: {
          "200": jsonSuccess(
            "Perfil del usuario",
            "ProfileSnapshot",
            "Perfil obtenido correctamente",
          ),
          "404": errorResponse(
            "`NOT_FOUND`: la cuenta de la sesión ya no existe (solo por una " +
              "carrera entre la validación de sesión y la lectura).",
          ),
        },
      }),
      patch: operation("patch", {
        operationId: "profileUpdateMe",
        tag: "Profile",
        summary: "Actualiza el perfil del rol autenticado",
        description:
          "Actualiza parcialmente el bloque del rol de la sesión: " +
          "`productor` para el productor, `empresa` para `comprador_b2b` y " +
          "`transportista` para el transportista. Debe enviarse exactamente " +
          "un bloque y con al menos un campo. `comprador_b2c` y " +
          "`administrador` no tienen perfil editable y enviar el bloque de " +
          "otro rol también se rechaza (403). `latitud` y `longitud` se " +
          "envían juntas. El NIT no es editable.",
        access: sessionAccess(
          PROFILE_EDITORS,
          "cada rol edita solo su propio bloque",
        ),
        rateLimit: envRateLimit(3),
        requestBody: jsonBody("ProfileUpdateRequestBody"),
        forbidden: [
          `${code("FORBIDDEN")}: el bloque enviado no corresponde al rol de la sesión, o el rol no tiene perfil editable`,
        ],
        responses: {
          "200": jsonSuccess(
            "Perfil actualizado",
            "ProfileSnapshot",
            "Perfil actualizado correctamente",
          ),
          "404": errorResponse(
            "`NOT_FOUND`: la cuenta no tiene la fila de perfil del rol " +
              "(productor, empresa o transportista) que se intenta editar.",
          ),
          "409": errorResponse(
            "`CONFLICT`: la placa del transportista ya está registrada.",
          ),
        },
      }),
    },
  };
}
