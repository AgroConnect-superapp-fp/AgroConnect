/**
 * Rutas de subida de archivos del contrato OpenAPI.
 */
import {
  PRODUCER_AND_ADMIN,
  code,
  errorResponse,
  jsonSuccess,
  operation,
  perMinute,
  sessionAccess,
} from "../support";
import type { PathItems } from "../support";

export function uploadsPaths(): PathItems {
  return {
    "/uploads/signature": {
      post: operation("post", {
        operationId: "uploadsCreateSignature",
        tag: "Uploads",
        summary: "Genera una firma de subida directa a Cloudinary",
        description:
          "Firma de corta duración para subir imágenes (jpg, jpeg, png, " +
          "webp, avif; máximo 10 MB) a la carpeta " +
          "`<CLOUDINARY_UPLOAD_FOLDER>/<id del usuario>`. El secreto de " +
          "Cloudinary nunca sale del servidor. Sin credenciales de " +
          "Cloudinary en el entorno responde 503.",
        access: sessionAccess(PRODUCER_AND_ADMIN),
        rateLimit: perMinute(20),
        forbidden: [
          `${code("FORBIDDEN")}: el rol no es \`productor\` ni \`administrador\``,
        ],
        responses: {
          "200": jsonSuccess(
            "Firma de subida",
            "UploadSignature",
            "Firma de subida generada",
          ),
          "503": errorResponse(
            "`SERVICE_UNAVAILABLE`: Cloudinary no está configurado en este " +
              "entorno, o la base de datos no está disponible. El cuerpo " +
              "no incluye detalles internos.",
          ),
        },
      }),
    },
  };
}
