import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';

/**
 * Banco de pruebas para migraciones SOBRE DATOS EXISTENTES.
 *
 * Cada instancia crea un schema desechable, aplica en orden los archivos
 * `migration.sql` reales de `prisma/migrations` (los mismos que `prisma migrate
 * deploy`) y deja que la prueba inserte filas «antiguas» antes de aplicar la
 * migración que se quiere comprobar. Así se demuestra que una migración no
 * rompe los datos que ya hay, algo que `migrate deploy` sobre una base vacía no
 * puede mostrar.
 *
 * El schema es propio de la instancia (`mig_<hex>`); `public` queda en el
 * `search_path` solo para resolver PostGIS. Cada archivo se envía en una sola
 * llamada (protocolo simple), de modo que PostgreSQL lo ejecuta como una
 * transacción implícita. OJO: `prisma migrate deploy` NO lo hace así, aplica cada
 * sentencia por separado y cada una se confirma sola; una prueba de fallo parcial
 * que dependa de eso debe comprobarse con `migrate deploy` (ver la cabecera de
 * `20261206120000_convert_timestamps_to_timestamptz`).
 */
const MIGRATIONS_DIR = path.resolve(__dirname, '../../prisma/migrations');

/** Zona horaria: solo nombres IANA (`America/Bogota`, `UTC`, `Etc/GMT+5`). */
const TIME_ZONE_PATTERN = /^[A-Za-z][A-Za-z0-9_+/-]{0,40}$/;

/** Nombres de las migraciones, en el orden en que se aplican. */
export function migrationNames(): string[] {
  return readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

export class MigrationSandbox {
  private readonly applied = new Set<string>();

  private constructor(
    readonly schema: string,
    readonly client: Client,
  ) {}

  /**
   * @param timeZone zona de la sesión (`SET TimeZone`) durante todo el ciclo de
   * vida del banco; por defecto, la del servidor.
   */
  static async create(timeZone?: string): Promise<MigrationSandbox> {
    if (timeZone !== undefined && !TIME_ZONE_PATTERN.test(timeZone)) {
      throw new Error(`Zona horaria no válida para la prueba: ${timeZone}`);
    }
    const connectionString = process.env['DATABASE_URL'];
    if (!connectionString) {
      throw new Error('DATABASE_URL es obligatoria para probar migraciones');
    }

    const client = new Client({ connectionString });
    await client.connect();

    const schema = `mig_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    try {
      await client.query(`CREATE SCHEMA "${schema}"`);
      await client.query(`SET search_path TO "${schema}", public`);
      if (timeZone !== undefined) {
        await client.query(`SET TimeZone TO '${timeZone}'`);
      }
    } catch (error) {
      await client.end();
      throw error;
    }

    return new MigrationSandbox(schema, client);
  }

  /** Aplica las migraciones anteriores a `name` (sin incluirla). */
  async applyBefore(name: string): Promise<void> {
    const names = migrationNames();
    if (!names.includes(name)) {
      throw new Error(`No existe la migración ${name}`);
    }
    for (const candidate of names.filter((item) => item < name)) {
      await this.apply(candidate);
    }
  }

  /** Aplica una migración concreta, una sola vez. */
  async apply(name: string): Promise<void> {
    if (this.applied.has(name)) {
      return;
    }
    await this.reapply(name);
    this.applied.add(name);
  }

  /** Vuelve a ejecutar el SQL de una migración (para comprobar que se puede repetir). */
  async reapply(name: string): Promise<void> {
    const sql = readFileSync(path.join(MIGRATIONS_DIR, name, 'migration.sql'), 'utf8');
    await this.client.query(sql);
  }

  /** Aplica todas las migraciones que falten. */
  async applyAll(): Promise<void> {
    for (const name of migrationNames()) {
      await this.apply(name);
    }
  }

  /** Borra el schema y cierra la conexión; es seguro llamarlo aunque la prueba falle. */
  async dispose(): Promise<void> {
    try {
      await this.client.query(`DROP SCHEMA IF EXISTS "${this.schema}" CASCADE`);
    } finally {
      await this.client.end();
    }
  }
}
