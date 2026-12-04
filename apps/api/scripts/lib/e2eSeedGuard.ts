/**
 * Guarda del fixture de administrador E2E (`scripts/seed-e2e-admin.ts`).
 *
 * El script crea o reinicia un administrador verificado, así que no debe poder
 * ejecutarse contra una base real por un `DATABASE_URL` equivocado. Vive aparte,
 * sin dependencias ni efectos al importarse, para poder probarla.
 *
 *  - `NODE_ENV=production` aborta siempre.
 *  - La base de datos debe terminar en `_test`; no hay opt-in para otras.
 */
export function assertE2eSeedAllowed(connectionString: string, nodeEnv: string | undefined): void {
  if (nodeEnv === 'production') {
    throw new Error('El administrador E2E no se siembra con NODE_ENV=production.');
  }

  const database = new URL(connectionString).pathname.replace(/^\//, '');
  if (!database.endsWith('_test')) {
    throw new Error(
      `El administrador E2E solo se siembra en una base terminada en _test (recibida: "${database}").`,
    );
  }
}
