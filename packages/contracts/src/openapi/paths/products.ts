/**
 * Rutas de productos y moderación del contrato OpenAPI.
 */
import {
  pendingProductsQuerySchema,
  productsQuerySchema,
} from "../../productSchemas";
import {
  ADMIN_ONLY,
  PRODUCER_AND_ADMIN,
  code,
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

export function productsPaths(): PathItems {
  return {
    "/products": {
      get: operation("get", {
        operationId: "productsList",
        tag: "Marketplace",
        summary:
          "Lista los productos del marketplace con búsqueda, filtros y paginación",
        description:
          "Catálogo público: solo productos con moderación `approved`; no " +
          "expone el identificador del productor.",
        access: publicAccess,
        rateLimit: perMinute(60),
        queryParameters: queryParameters(
          toJsonSchema(productsQuerySchema, { io: "input" }),
        ),
        responses: {
          "200": jsonSuccess(
            "Productos del marketplace",
            "ProductList",
            "Productos del marketplace obtenidos",
          ),
        },
      }),
      post: operation("post", {
        operationId: "productsPublish",
        tag: "Marketplace",
        summary: "Publica un producto (productor o administrador)",
        description:
          "El productor del producto es siempre el usuario de la sesión. " +
          "Máximo 6 imágenes (422 si se excede). El producto nace pendiente " +
          "de moderación y no aparece en el catálogo público hasta que un " +
          "administrador lo apruebe.",
        access: sessionAccess(PRODUCER_AND_ADMIN),
        rateLimit: perMinute(10),
        requestBody: jsonBody("PublishProductRequestBody"),
        forbidden: [
          `${code("FORBIDDEN")}: el rol no es \`productor\` ni \`administrador\``,
        ],
        responses: {
          "201": jsonSuccess(
            "Producto publicado",
            "Product",
            "Producto publicado correctamente",
          ),
        },
      }),
    },
    "/products/pending": {
      get: operation("get", {
        operationId: "productsListPending",
        tag: "Marketplace",
        summary:
          "Lista productos pendientes de moderación (solo administrador)",
        description:
          "Cola de moderación: productos en estado `pending`, paginada con " +
          "`limit` y `offset`.",
        access: sessionAccess(ADMIN_ONLY),
        rateLimit: perMinute(30),
        queryParameters: queryParameters(
          toJsonSchema(pendingProductsQuerySchema, { io: "input" }),
        ),
        forbidden: [`${code("FORBIDDEN")}: el rol no es \`administrador\``],
        responses: {
          "200": jsonSuccess(
            "Productos pendientes",
            "ProductList",
            "Productos pendientes de moderación",
          ),
        },
      }),
    },
    "/products/{id}/moderation": {
      patch: operation("patch", {
        operationId: "productsModerate",
        tag: "Marketplace",
        summary: "Aprueba o rechaza un producto (solo administrador)",
        description:
          "Fija el estado de moderación del producto (`approved` o " +
          "`rejected`).",
        access: sessionAccess(ADMIN_ONLY),
        rateLimit: perMinute(30),
        pathParameter: "ProductId",
        requestBody: jsonBody("UpdateProductModerationRequestBody"),
        forbidden: [`${code("FORBIDDEN")}: el rol no es \`administrador\``],
        responses: {
          "200": jsonSuccess(
            "Producto moderado",
            "Product",
            "Producto aprobado",
          ),
          "404": errorResponse("`NOT_FOUND`: el producto no existe."),
        },
      }),
    },
    "/products/{id}": {
      patch: operation("patch", {
        operationId: "productsUpdateImages",
        tag: "Marketplace",
        summary: "Actualiza las imágenes de un producto del propietario",
        description:
          "Un productor solo edita sus propios productos y su edición " +
          "devuelve el producto a moderación `pending`; un administrador " +
          "puede editar cualquiera y no cambia el estado de moderación. " +
          "Máximo 6 imágenes (422 si se excede).",
        access: sessionAccess(
          PRODUCER_AND_ADMIN,
          "el productor solo sobre sus productos",
        ),
        rateLimit: perMinute(20),
        pathParameter: "ProductId",
        requestBody: jsonBody("UpdateProductImagesRequestBody"),
        forbidden: [
          `${code("FORBIDDEN")}: el rol no es \`productor\` ni \`administrador\``,
          `${code("FORBIDDEN")}: el producto pertenece a otro productor`,
        ],
        responses: {
          "200": jsonSuccess(
            "Imágenes actualizadas",
            "Product",
            "Imágenes del producto actualizadas",
          ),
          "404": errorResponse("`NOT_FOUND`: el producto no existe."),
        },
      }),
    },
  };
}
