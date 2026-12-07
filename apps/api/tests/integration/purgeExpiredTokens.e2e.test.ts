import { randomUUID } from 'node:crypto';
import { PurgeExpiredTokensUseCase } from '../../src/modules/identity/application/use-cases/PurgeExpiredTokensUseCase';
import { PrismaExpiredTokenPurger } from '../../src/modules/identity/infrastructure/repositories/PrismaExpiredTokenPurger';
import { PrismaService } from '../../src/prisma/prisma.service';
import { closePrismaService } from '../helpers/closePrismaService';

/**
 * E4: la purga de tokens vencidos contra PostgreSQL real.
 *
 * El «ahora» de la corrida se inyecta y queda MUY atrás en el calendario
 * (año 2001): las filas que crean otras suites (con fechas actuales) nunca
 * están vencidas respecto a ese instante, así que la purga no las toca y los
 * recuentos de esta suite son exactos aunque la base no esté vacía.
 */
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = new Date('2001-01-31T12:00:00.000Z');
const at = (offsetMs: number): Date => new Date(NOW.getTime() + offsetMs);
const RETENTION = 7 * DAY;

describe('Purga de tokens vencidos (integración, E4)', () => {
  let prisma: PrismaService;
  let userId: string;
  const suffix = randomUUID().replace(/-/g, '').slice(0, 10);
  const email = `purga.${suffix}@example.com`;

  /** Los hashes son únicos por corrida y llevan la etiqueta del caso. */
  const hash = (label: string): string => `purga-${suffix}-${label}`;

  async function refresh(
    label: string,
    familyId: string,
    expiresAt: Date,
    options: { revoked?: boolean; generation?: number; rotatedAt?: Date | null } = {},
  ): Promise<string> {
    const row = await prisma.refreshToken.create({
      data: {
        userId,
        tokenHash: hash(label),
        familyId,
        generation: options.generation ?? 0,
        expiresAt,
        revoked: options.revoked ?? false,
        // Por defecto, un token revocado se rotó al vencer; se puede fijar a mano.
        rotatedAt:
          options.rotatedAt !== undefined ? options.rotatedAt : options.revoked ? expiresAt : null,
      },
    });
    return row.id;
  }

  async function passwordReset(label: string, expiresAt: Date, usedAt?: Date): Promise<string> {
    const row = await prisma.passwordResetToken.create({
      data: { userId, tokenHash: hash(`pr-${label}`), expiresAt, usedAt: usedAt ?? null },
    });
    return row.id;
  }

  async function emailVerification(label: string, expiresAt: Date): Promise<string> {
    const row = await prisma.emailVerificationToken.create({
      data: { userId, tokenHash: hash(`ev-${label}`), expiresAt },
    });
    return row.id;
  }

  async function survivors(table: 'refresh' | 'pr' | 'ev', ids: string[]): Promise<string[]> {
    const where = { id: { in: ids } };
    const rows =
      table === 'refresh'
        ? await prisma.refreshToken.findMany({ where, select: { id: true } })
        : table === 'pr'
          ? await prisma.passwordResetToken.findMany({ where, select: { id: true } })
          : await prisma.emailVerificationToken.findMany({ where, select: { id: true } });
    return rows.map((row) => row.id).sort();
  }

  async function removeFixtures(): Promise<void> {
    // Los tokens caen por ON DELETE CASCADE al borrar al usuario de la prueba.
    await prisma.user.deleteMany({ where: { email } });
  }

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.onModuleInit();

    const role = await prisma.role.findUniqueOrThrow({ where: { name: 'productor' } });
    const user = await prisma.user.create({
      data: {
        fullName: 'Prueba Purga',
        document: `P${suffix}`,
        email,
        phone: `3${suffix}`,
        passwordHash: 'hash-de-prueba',
        roleId: role.id,
        acceptsDataProcessing: true,
      },
    });
    userId = user.id;
  });

  afterAll(async () => {
    await removeFixtures();
    await closePrismaService(prisma);
  });

  describe('qué conserva y qué borra', () => {
    let purgeable: string[];
    let kept: string[];
    let purgeablePasswordReset: string[];
    let keptPasswordReset: string[];
    let purgeableEmail: string[];
    let keptEmail: string[];

    beforeAll(async () => {
      const family = (): string => randomUUID();

      // --- Refresh tokens ---
      const [abandoned, rotatedOld, revokedPastCutoff, neverRevokedAncient] = [
        // Sesión abandonada: venció y nunca se revocó.
        await refresh('abandonada', family(), at(-HOUR)),
        // Revocado y vencido hace 8 días: fuera de la ventana de auditoría.
        await refresh('rotado-viejo', family(), at(-8 * DAY), { revoked: true }),
        // Un milisegundo más allá de la ventana de 7 días.
        await refresh('revocado-pasado-el-corte', family(), at(-RETENTION - 1), { revoked: true }),
        await refresh('sin-revocar-antiguo', family(), at(-400 * DAY)),
      ];

      const rotatedRecent = await refresh('rotado-reciente', family(), at(-2 * DAY), {
        revoked: true,
      });
      const live = await refresh('vigente', family(), at(DAY));
      const loggedOut = await refresh('cerrada-sesion', family(), at(20 * DAY), { revoked: true });
      const expiresExactlyNow = await refresh('vence-justo-ahora', family(), at(0));
      const revokedAtCutoff = await refresh(
        'revocado-justo-en-el-corte',
        family(),
        at(-RETENTION),
        {
          revoked: true,
        },
      );

      // Familia activa: la rotación de hace 30 días se borra aunque la sesión siga
      // viva (retención desde la rotación); el token vigente de la familia se conserva.
      const activeFamily = family();
      const activeOldRotation = await refresh('familia-activa-vieja', activeFamily, at(-30 * DAY), {
        revoked: true,
        generation: 0,
      });
      const activeCurrent = await refresh('familia-activa-vigente', activeFamily, at(DAY), {
        generation: 1,
      });

      // Familia revocada por completo: se borra lo viejo y se conserva lo reciente.
      const deadFamily = family();
      const deadOld = await refresh('familia-muerta-vieja', deadFamily, at(-10 * DAY), {
        revoked: true,
        generation: 0,
      });
      const deadRecent = await refresh('familia-muerta-reciente', deadFamily, at(-3 * DAY), {
        revoked: true,
        generation: 1,
      });

      purgeable = [
        abandoned,
        rotatedOld,
        revokedPastCutoff,
        neverRevokedAncient,
        deadOld,
        activeOldRotation,
      ].sort();
      kept = [
        rotatedRecent,
        live,
        loggedOut,
        expiresExactlyNow,
        revokedAtCutoff,
        activeCurrent,
        deadRecent,
      ].sort();

      // --- Recuperación de contraseña ---
      purgeablePasswordReset = [
        await passwordReset('vencido-sin-usar', at(-HOUR)),
        await passwordReset('vencido-usado', at(-3 * DAY), at(-3 * DAY - HOUR)),
      ].sort();
      keptPasswordReset = [
        await passwordReset('vigente', at(HOUR)),
        await passwordReset('vigente-ya-usado', at(HOUR), at(-HOUR)),
        await passwordReset('vence-justo-ahora', at(0)),
      ].sort();

      // --- Verificación de correo ---
      purgeableEmail = [
        await emailVerification('v1', at(-HOUR)),
        await emailVerification('v2', at(-2 * HOUR)),
        await emailVerification('v3', at(-DAY)),
        await emailVerification('v4', at(-30 * DAY)),
      ].sort();
      keptEmail = [await emailVerification('vigente', at(DAY))].sort();
    });

    it('borra por lotes lo vencido y deja el resto: cuántos quedan', async () => {
      const useCase = new PurgeExpiredTokensUseCase(new PrismaExpiredTokenPurger(prisma, 'public'));

      const report = await useCase.execute({ now: NOW, batchSize: 2 });

      expect(report).toEqual({
        passwordResetTokens: 2,
        emailVerificationTokens: 4,
        refreshTokens: 6,
        total: 12,
        // password_reset: 2 + vacío; email: 2 + 2 + vacío; refresh: 2 + 2 + 2 + vacío.
        batches: 9,
        truncated: false,
      });

      expect(await survivors('refresh', [...purgeable, ...kept])).toEqual(kept);
      expect(await survivors('pr', [...purgeablePasswordReset, ...keptPasswordReset])).toEqual(
        keptPasswordReset,
      );
      expect(await survivors('ev', [...purgeableEmail, ...keptEmail])).toEqual(keptEmail);

      // De todo lo que sembró la suite quedan exactamente 7 + 3 + 1 filas.
      const remaining = await prisma.$queryRaw<Array<{ total: bigint }>>`
        SELECT (
          (SELECT count(*) FROM refresh_tokens WHERE user_id = ${userId}::uuid) +
          (SELECT count(*) FROM password_reset_tokens WHERE user_id = ${userId}::uuid) +
          (SELECT count(*) FROM email_verification_tokens WHERE user_id = ${userId}::uuid)
        )::bigint AS total
      `;
      expect(Number(remaining[0]?.total)).toBe(11);
    });

    it('es idempotente: una segunda corrida no encuentra nada que borrar', async () => {
      const useCase = new PurgeExpiredTokensUseCase(new PrismaExpiredTokenPurger(prisma, 'public'));

      const report = await useCase.execute({ now: NOW, batchSize: 2 });

      expect(report.total).toBe(0);
      expect(report.truncated).toBe(false);
      expect(await survivors('refresh', kept)).toEqual(kept);
    });

    it('con el reloj real borra lo vencido y respeta lo vigente', async () => {
      const real = Date.now();
      const expired = await emailVerification('real-vencido', new Date(real - HOUR));
      const alive = await emailVerification('real-vigente', new Date(real + HOUR));
      const expiredRefresh = await refresh('real-vencido', randomUUID(), new Date(real - HOUR));
      const liveRefresh = await refresh('real-vigente', randomUUID(), new Date(real + HOUR));

      const report = await new PurgeExpiredTokensUseCase(
        new PrismaExpiredTokenPurger(prisma, 'public'),
      ).execute();

      expect(report.emailVerificationTokens).toBeGreaterThanOrEqual(1);
      expect(report.refreshTokens).toBeGreaterThanOrEqual(1);
      expect(await survivors('ev', [expired, alive])).toEqual([alive]);
      expect(await survivors('refresh', [expiredRefresh, liveRefresh])).toEqual([liveRefresh]);
    });
  });

  describe('dos purgas a la vez', () => {
    it('no se pisan ni borran dos veces la misma fila (SKIP LOCKED)', async () => {
      const ids: string[] = [];
      for (let index = 0; index < 40; index += 1) {
        ids.push(await passwordReset(`concurrente-${index}`, at(-DAY - index)));
      }
      const purger = new PrismaExpiredTokenPurger(prisma, 'public');

      const [first, second] = await Promise.all([
        new PurgeExpiredTokensUseCase(purger).execute({ now: NOW, batchSize: 5 }),
        new PurgeExpiredTokensUseCase(purger).execute({ now: NOW, batchSize: 5 }),
      ]);

      expect(first.passwordResetTokens + second.passwordResetTokens).toBe(40);
      expect(await survivors('pr', ids)).toEqual([]);
    });
  });

  describe('schema distinto de public (DATABASE_SCHEMA=agroconnect)', () => {
    const schema = `purga_alt_${suffix}`;

    beforeAll(async () => {
      await prisma.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
      for (const table of [
        'refresh_tokens',
        'password_reset_tokens',
        'email_verification_tokens',
      ]) {
        await prisma.$executeRawUnsafe(
          `CREATE TABLE "${schema}"."${table}" (LIKE "public"."${table}" INCLUDING ALL)`,
        );
      }
    });

    afterAll(async () => {
      await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    });

    it('califica las tablas con el schema: no toca las de public', async () => {
      const family = randomUUID();
      await prisma.$executeRawUnsafe(
        `INSERT INTO "${schema}"."refresh_tokens"
           (id, user_id, token_hash, family_id, generation, expira_en, revocado)
         VALUES
           ('${randomUUID()}', '${userId}', 'alt-vencido', '${randomUUID()}', 0, '2001-01-30T00:00:00Z', false),
           ('${randomUUID()}', '${userId}', 'alt-vigente', '${family}', 0, '2001-02-02T00:00:00Z', false)`,
      );
      await prisma.$executeRawUnsafe(
        `INSERT INTO "${schema}"."password_reset_tokens" (id, user_id, token_hash, expira_en)
         VALUES ('${randomUUID()}', '${userId}', 'alt-pr', '2001-01-30T00:00:00Z')`,
      );
      await prisma.$executeRawUnsafe(
        `INSERT INTO "${schema}"."email_verification_tokens" (id, user_id, token_hash, expira_en)
         VALUES ('${randomUUID()}', '${userId}', 'alt-ev', '2001-01-30T00:00:00Z')`,
      );
      const publicBefore = await prisma.refreshToken.count({ where: { userId } });

      const report = await new PurgeExpiredTokensUseCase(
        new PrismaExpiredTokenPurger(prisma, schema),
      ).execute({ now: NOW });

      expect(report).toMatchObject({
        refreshTokens: 1,
        passwordResetTokens: 1,
        emailVerificationTokens: 1,
        total: 3,
      });
      const left = await prisma.$queryRawUnsafe<Array<{ token_hash: string }>>(
        `SELECT token_hash FROM "${schema}"."refresh_tokens"`,
      );
      expect(left.map((row) => row.token_hash)).toEqual(['alt-vigente']);
      expect(await prisma.refreshToken.count({ where: { userId } })).toBe(publicBefore);
    });
  });

  describe('retención desde la rotación (la cadena de una sesión activa no crece sin límite)', () => {
    it('borra lo rotado hace más de 7 días aunque la familia siga viva y conserva el resto', async () => {
      // Una sola familia VIVA (tiene un token vigente) con cinco eslabones.
      const family = randomUUID();
      const rotated8DaysAgo = await refresh('rot-hace-8-dias', family, at(-DAY), {
        revoked: true,
        rotatedAt: at(-8 * DAY),
        generation: 0,
      });
      // Rotado hace 8 días pero aún no vencido (refresh con vida mayor que la ventana):
      // solo la regla nueva lo alcanza.
      const rotated8DaysAgoUnexpired = await refresh(
        'rot-hace-8-dias-sin-vencer',
        family,
        at(3 * DAY),
        {
          revoked: true,
          rotatedAt: at(-8 * DAY),
          generation: 1,
        },
      );
      const rotated1DayAgo = await refresh('rot-hace-1-dia', family, at(DAY), {
        revoked: true,
        rotatedAt: at(-DAY),
        generation: 2,
      });
      // Justo en el corte de 7 días: la comparación es estricta, se conserva.
      const rotatedAtCutoff = await refresh('rot-en-el-corte', family, at(DAY), {
        revoked: true,
        rotatedAt: at(-RETENTION),
        generation: 3,
      });
      const live = await refresh('rot-vigente', family, at(2 * DAY), { generation: 4 });

      const report = await new PurgeExpiredTokensUseCase(
        new PrismaExpiredTokenPurger(prisma, 'public'),
      ).execute({ now: NOW, batchSize: 2 });

      expect(report.refreshTokens).toBe(2);
      expect(
        await survivors('refresh', [
          rotated8DaysAgo,
          rotated8DaysAgoUnexpired,
          rotated1DayAgo,
          rotatedAtCutoff,
          live,
        ]),
      ).toEqual([rotated1DayAgo, rotatedAtCutoff, live].sort());
    });
  });

  describe('el lote respeta su tamaño aunque las estadísticas de la tabla estén desactualizadas', () => {
    /**
     * Con estadísticas de una tabla de 1 fila, PostgreSQL puede planificar
     * `DELETE ... WHERE id IN (SELECT ... LIMIT n FOR UPDATE SKIP LOCKED)` como un
     * Nested Loop que vuelve a ejecutar la subconsulta por cada fila de la tabla. Las
     * filas que el mismo DELETE ya borró se saltan al bloquear de nuevo, así que cada
     * reejecución trae otras `n` filas y el lote borra más de `n` (todas las vencidas si
     * las más viejas están primero en disco). Esta prueba arma justo esa situación y es
     * determinista: ningún autovacuum recalcula estadísticas con 10 filas modificadas.
     */
    const schema = `purga_lote_${suffix}`;
    const BATCH = 2;
    const TABLES = [
      { kind: 'password_reset', table: 'password_reset_tokens' },
      { kind: 'email_verification', table: 'email_verification_tokens' },
      { kind: 'refresh', table: 'refresh_tokens' },
    ] as const;

    /** Vencen en orden ascendente de `minute`: la fila más vieja es la primera en insertarse. */
    const EXPIRED = `timestamptz '2001-01-01T00:00:00Z' + (minute || ' minutes')::interval`;
    const LIVE = `timestamptz '2001-03-01T00:00:00Z'`;

    const insertRows = (
      table: string,
      firstMinute: number,
      lastMinute: number,
      expiresAt: string,
      tag: string,
    ): string => {
      const refreshColumns = table === 'refresh_tokens' ? ', family_id, generation, revocado' : '';
      const refreshValues = table === 'refresh_tokens' ? ', gen_random_uuid(), 0, false' : '';
      return `INSERT INTO "${schema}"."${table}" (id, user_id, token_hash, expira_en${refreshColumns})
        SELECT gen_random_uuid(), '${userId}'::uuid, '${tag}-' || minute::text, ${expiresAt}${refreshValues}
        FROM generate_series(${firstMinute}, ${lastMinute}) AS minute
        ORDER BY minute`;
    };

    beforeAll(async () => {
      await prisma.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
      for (const { table } of TABLES) {
        await prisma.$executeRawUnsafe(
          `CREATE TABLE "${schema}"."${table}" (LIKE "public"."${table}" INCLUDING ALL)`,
        );
      }
    });

    afterAll(async () => {
      await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    });

    it.each(TABLES)(
      '$kind: un lote borra exactamente el tamaño pedido',
      async ({ kind, table }) => {
        const target = `"${schema}"."${table}"`;
        await prisma.$executeRawUnsafe(`TRUNCATE ${target}`);
        // Una sola fila (la más vieja) y estadísticas calculadas: la base cree que hay 1 fila.
        await prisma.$executeRawUnsafe(insertRows(table, 0, 0, EXPIRED, 'semilla'));
        await prisma.$executeRawUnsafe(`ANALYZE ${target}`);
        // Entran 8 vencidas más, en orden de vencimiento, y 1 vigente, sin recalcular.
        await prisma.$executeRawUnsafe(insertRows(table, 1, 8, EXPIRED, 'vencido'));
        await prisma.$executeRawUnsafe(insertRows(table, 9, 9, LIVE, 'vigente'));

        const deleted = await new PrismaExpiredTokenPurger(prisma, schema).purgeBatch(
          kind,
          { now: NOW, revokedRetentionMs: RETENTION },
          BATCH,
        );

        expect(deleted).toBe(BATCH);
        const left = await prisma.$queryRawUnsafe<Array<{ total: bigint }>>(
          `SELECT count(*)::bigint AS total FROM ${target}`,
        );
        expect(Number(left[0]?.total)).toBe(10 - BATCH);
      },
    );
  });
});
