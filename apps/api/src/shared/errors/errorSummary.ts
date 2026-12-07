/**
 * Resumen de un error apto para los logs.
 *
 * Los errores de los drivers (nodemailer, pg, Prisma) arrastran datos que no
 * deben llegar al log (SPEC §8): el destinatario de un correo en `message`,
 * `response` o `rejected`; el cliente completo de `pg` en `err.client` (con
 * los parámetros de conexión y, si se configuró, la CA de TLS); los valores de
 * una consulta fallida en el mensaje de Prisma. Este resumen conserva solo lo
 * que sirve para diagnosticar: el tipo de error y su código.
 */
export interface ErrorSummary {
  readonly name: string;
  readonly code?: string;
}

/** Nombre de la clase del error (`DatabaseError` y no el `name: 'error'` de pg). */
function errorTypeName(error: object): string {
  const constructorName = error.constructor?.name;
  if (
    typeof constructorName === 'string' &&
    constructorName !== '' &&
    constructorName !== 'Object'
  ) {
    return constructorName;
  }
  if ('name' in error && typeof error.name === 'string' && error.name !== '') {
    return error.name;
  }
  return 'Error';
}

export function summarizeError(error: unknown): ErrorSummary {
  if (typeof error !== 'object' || error === null) {
    return { name: typeof error };
  }

  const name = errorTypeName(error);
  if ('code' in error && (typeof error.code === 'string' || typeof error.code === 'number')) {
    return { name, code: String(error.code) };
  }
  return { name };
}
