/**
 * Rutas de parcelas del contrato OpenAPI.
 */
import { ROLE_NAMES } from "../../authSchemas";
import {
  listMyPlotsQuerySchema,
  nearbyPlotsQuerySchema,
} from "../../plotSchemas";
import {
  PRODUCER_AND_ADMIN,
  code,
  emptySuccess,
  errorResponse,
  jsonBody,
  jsonSuccess,
  operation,
  perMinute,
  publicAccess,
  queryParameters,
  sessionAccess,
  toJsonSchema,
} from "../support";
import type { PathItems } from "../support";

export function plotsPaths(): PathItems {
  return {
    "/plots": {
      get: operation("get", {
        operationId: "plotsList",
        tag: "Geography",
        summary:
          "Lista paginada de las parcelas del agricultor autenticado (solo productor o administrador)",
        description:
          "Devuelve únicamente las parcelas de la sesión: el propietario " +
          "sale de la sesión, nunca de la petición. Paginación con `limit` " +
          "y `offset`.",
        access: sessionAccess(PRODUCER_AND_ADMIN),
        rateLimit: perMinute(60),
        queryParameters: queryParameters(
          toJsonSchema(listMyPlotsQuerySchema, { io: "input" }),
        ),
        forbidden: [
          `${code("FORBIDDEN")}: el rol no es \`productor\` ni \`administrador\``,
        ],
        responses: {
          "200": jsonSuccess(
            "Parcelas del agricultor autenticado",
            "PlotList",
            "Parcelas del agricultor obtenidas",
          ),
        },
      }),
      post: operation("post", {
        operationId: "plotsCreate",
        tag: "Geography",
        summary: "Registra una parcela con su geometría (PostGIS)",
        description:
          "El propietario es siempre el usuario de la sesión. La geometría " +
          "debe ser válida (un anillo, al menos 3 vértices, dentro de " +
          "Colombia); si no, 422. El centroide y el área los calcula " +
          "PostGIS.",
        access: sessionAccess(PRODUCER_AND_ADMIN),
        rateLimit: perMinute(10),
        requestBody: jsonBody("CreatePlotRequestBody"),
        forbidden: [
          `${code("FORBIDDEN")}: el rol no es \`productor\` ni \`administrador\``,
        ],
        responses: {
          "201": jsonSuccess(
            "Parcela creada; centroide y área calculados por PostGIS",
            "Plot",
            "Parcela registrada correctamente",
          ),
        },
      }),
    },
    "/plots/{id}": {
      get: operation("get", {
        operationId: "plotsGet",
        tag: "Geography",
        summary: "Obtiene una parcela del agricultor autenticado",
        description:
          "Una parcela que existe pero pertenece a otro agricultor responde " +
          "403 (no 404), para distinguir «no existe» de «no es tuya».",
        access: sessionAccess(ROLE_NAMES, "solo el propietario de la parcela"),
        rateLimit: perMinute(60),
        pathParameter: "PlotId",
        forbidden: [
          `${code("FORBIDDEN")}: la parcela pertenece a otro agricultor`,
        ],
        responses: {
          "200": jsonSuccess(
            "Parcela solicitada",
            "Plot",
            "Parcela obtenida correctamente",
          ),
          "404": errorResponse(
            "`NOT_FOUND`: la parcela no existe o fue eliminada.",
          ),
        },
      }),
      patch: operation("patch", {
        operationId: "plotsUpdate",
        tag: "Geography",
        summary:
          "Actualiza parcialmente una parcela del agricultor autenticado",
        description:
          "Envía al menos un campo (si no, 422). Si cambia la geometría, " +
          "PostGIS recalcula centroide y área.",
        access: sessionAccess(
          PRODUCER_AND_ADMIN,
          "solo el propietario de la parcela",
        ),
        rateLimit: perMinute(20),
        pathParameter: "PlotId",
        requestBody: jsonBody("UpdatePlotRequestBody"),
        forbidden: [
          `${code("FORBIDDEN")}: el rol no es \`productor\` ni \`administrador\``,
          `${code("FORBIDDEN")}: la parcela pertenece a otro agricultor`,
        ],
        responses: {
          "200": jsonSuccess(
            "Parcela actualizada; centroide y área recalculados por PostGIS",
            "Plot",
            "Parcela actualizada correctamente",
          ),
          "404": errorResponse(
            "`NOT_FOUND`: la parcela no existe o fue eliminada.",
          ),
        },
      }),
      delete: operation("delete", {
        operationId: "plotsDelete",
        tag: "Geography",
        summary: "Elimina (soft delete) una parcela del agricultor autenticado",
        description:
          "Baja lógica: la fila se marca como eliminada y deja de aparecer " +
          "en las consultas.",
        access: sessionAccess(
          PRODUCER_AND_ADMIN,
          "solo el propietario de la parcela",
        ),
        rateLimit: perMinute(20),
        pathParameter: "PlotId",
        forbidden: [
          `${code("FORBIDDEN")}: el rol no es \`productor\` ni \`administrador\``,
          `${code("FORBIDDEN")}: la parcela pertenece a otro agricultor`,
        ],
        responses: {
          "204": emptySuccess("Parcela eliminada"),
          "404": errorResponse(
            "`NOT_FOUND`: la parcela no existe o ya fue eliminada.",
          ),
        },
      }),
    },
    "/plots/nearby": {
      get: operation("get", {
        operationId: "plotsListNearby",
        tag: "Geography",
        summary:
          "Busca parcelas dentro de un radio alrededor de un punto (PostGIS ST_DWithin)",
        description:
          "Búsqueda pública. Devuelve una proyección reducida (sin " +
          "`farmerId`, `boundary` ni `centroid`) con `distanceKm`, la " +
          "distancia en km que calcula PostGIS.",
        access: publicAccess,
        rateLimit: perMinute(60),
        // `io: 'input'`: el documento describe lo que el cliente envía; el
        // campo con `.default()` (radius) no es obligatorio en la query.
        queryParameters: queryParameters(
          toJsonSchema(nearbyPlotsQuerySchema, { io: "input" }),
        ),
        responses: {
          "200": jsonSuccess(
            "Parcelas dentro del radio de búsqueda, con su distancia en km",
            "NearbyPlotList",
            "Búsqueda de parcelas cercanas realizada",
          ),
        },
      }),
    },
  };
}
