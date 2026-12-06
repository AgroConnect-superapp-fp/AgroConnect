import 'dotenv/config';
import { defineConfig } from 'prisma/config';
import { buildPrismaDatabaseUrl } from './prisma/databaseUrl';

/**
 * Configuración de Prisma 7 para @agroconnect/api.
 *
 * El esquema es ÚNICO para todo el monorepo y vive en
 * `apps/api/prisma/schema.prisma`; el cliente se genera en `src/generated`
 * (opción `output` del generador). El backend legacy que compartía este
 * esquema se retiró el 2026-11-02.
 *
 * `prisma generate` NO abre conexión con la base de datos, por eso se usa una
 * URL de reserva cuando DATABASE_URL no está definida (instalaciones en CI).
 * `prisma migrate` sí exige la URL real y recibe `DATABASE_SCHEMA` como
 * `?schema=...` para que CLI y runtime apunten al mismo lugar.
 */
const fallbackUrl = 'postgresql://postgres:postgres@localhost:5432/postgres';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    url: buildPrismaDatabaseUrl(
      process.env.DATABASE_URL ?? fallbackUrl,
      process.env.DATABASE_SCHEMA,
      fallbackUrl,
    ),
  },
});
