import {
  DEFAULT_PURGE_BATCH_SIZE,
  DEFAULT_PURGE_MAX_BATCHES,
  MAX_PURGE_BATCH_SIZE,
  PurgeExpiredTokensUseCase,
  REVOKED_REFRESH_RETENTION_MS,
} from '../../../src/modules/identity/application/use-cases/PurgeExpiredTokensUseCase';
import type {
  ExpiredTokenPurger,
  PurgeableTokenKind,
  TokenPurgePolicy,
} from '../../../src/modules/identity/domain/interfaces/ExpiredTokenPurger';

interface PurgeCall {
  kind: PurgeableTokenKind;
  policy: TokenPurgePolicy;
  limit: number;
}

/** Purgador en memoria: cada tipo tiene un número de filas vencidas por borrar. */
class FakeExpiredTokenPurger implements ExpiredTokenPurger {
  readonly calls: PurgeCall[] = [];

  constructor(private readonly remaining: Record<PurgeableTokenKind, number>) {}

  purgeBatch(kind: PurgeableTokenKind, policy: TokenPurgePolicy, limit: number): Promise<number> {
    this.calls.push({ kind, policy, limit });
    const deleted = Math.min(this.remaining[kind], limit);
    this.remaining[kind] -= deleted;
    return Promise.resolve(deleted);
  }
}

const NOW = new Date('2026-12-05T12:00:00.000Z');

describe('PurgeExpiredTokensUseCase', () => {
  it('recorre los tres tipos en orden y suma lo borrado de cada uno', async () => {
    const purger = new FakeExpiredTokenPurger({
      password_reset: 3,
      email_verification: 5,
      refresh: 7,
    });
    const useCase = new PurgeExpiredTokensUseCase(purger);

    const report = await useCase.execute({ now: NOW });

    expect(report).toEqual({
      passwordResetTokens: 3,
      emailVerificationTokens: 5,
      refreshTokens: 7,
      total: 15,
      batches: 3,
      truncated: false,
    });
    expect(purger.calls.map((call) => call.kind)).toEqual([
      'password_reset',
      'email_verification',
      'refresh',
    ]);
  });

  it('usa el lote por defecto y repite mientras el lote venga completo', async () => {
    const purger = new FakeExpiredTokenPurger({
      password_reset: 0,
      email_verification: 0,
      refresh: DEFAULT_PURGE_BATCH_SIZE * 2 + 1,
    });
    const useCase = new PurgeExpiredTokensUseCase(purger);

    const report = await useCase.execute({ now: NOW });

    const refreshCalls = purger.calls.filter((call) => call.kind === 'refresh');
    expect(refreshCalls).toHaveLength(3);
    expect(refreshCalls.every((call) => call.limit === DEFAULT_PURGE_BATCH_SIZE)).toBe(true);
    expect(report.refreshTokens).toBe(DEFAULT_PURGE_BATCH_SIZE * 2 + 1);
    expect(report.truncated).toBe(false);
  });

  it('un lote exacto obliga a un lote extra para comprobar que no quedan filas', async () => {
    const purger = new FakeExpiredTokenPurger({
      password_reset: 4,
      email_verification: 0,
      refresh: 0,
    });
    const useCase = new PurgeExpiredTokensUseCase(purger);

    const report = await useCase.execute({ batchSize: 2, now: NOW });

    // 2 + 2 filas y un tercer lote vacío que confirma el final.
    expect(purger.calls.filter((call) => call.kind === 'password_reset')).toHaveLength(3);
    expect(report.passwordResetTokens).toBe(4);
    expect(report.truncated).toBe(false);
  });

  it('marca la corrida como truncada al agotar maxBatches con el último lote completo', async () => {
    const purger = new FakeExpiredTokenPurger({
      password_reset: 0,
      email_verification: 0,
      refresh: 100,
    });
    const useCase = new PurgeExpiredTokensUseCase(purger);

    const report = await useCase.execute({ batchSize: 10, maxBatches: 3, now: NOW });

    expect(report.refreshTokens).toBe(30);
    expect(report.truncated).toBe(true);
    expect(purger.calls.filter((call) => call.kind === 'refresh')).toHaveLength(3);
  });

  it('no marca truncada si el último lote permitido ya venía incompleto', async () => {
    const purger = new FakeExpiredTokenPurger({
      password_reset: 0,
      email_verification: 0,
      refresh: 25,
    });
    const useCase = new PurgeExpiredTokensUseCase(purger);

    const report = await useCase.execute({ batchSize: 10, maxBatches: 3, now: NOW });

    expect(report.refreshTokens).toBe(25);
    expect(report.truncated).toBe(false);
  });

  it('aplica el mismo instante y la retención de 7 días a todos los lotes', async () => {
    const purger = new FakeExpiredTokenPurger({
      password_reset: 5,
      email_verification: 5,
      refresh: 5,
    });
    const useCase = new PurgeExpiredTokensUseCase(purger);

    await useCase.execute({ batchSize: 2, now: NOW });

    expect(purger.calls.length).toBeGreaterThan(3);
    for (const call of purger.calls) {
      expect(call.policy.now).toBe(NOW);
      expect(call.policy.revokedRetentionMs).toBe(REVOKED_REFRESH_RETENTION_MS);
    }
    expect(REVOKED_REFRESH_RETENTION_MS).toBe(7 * 24 * 60 * 60 * 1000);
  });

  it('toma la hora de la corrida cuando no se informa `now`', async () => {
    const purger = new FakeExpiredTokenPurger({
      password_reset: 0,
      email_verification: 0,
      refresh: 0,
    });
    const useCase = new PurgeExpiredTokensUseCase(purger);
    const before = Date.now();

    await useCase.execute();

    const instants = new Set(purger.calls.map((call) => call.policy.now.getTime()));
    expect(instants.size).toBe(1);
    const [instant] = [...instants];
    expect(instant).toBeGreaterThanOrEqual(before);
    expect(instant).toBeLessThanOrEqual(Date.now());
    expect(DEFAULT_PURGE_MAX_BATCHES).toBeGreaterThan(1);
  });

  it.each([0, -1, 1.5, MAX_PURGE_BATCH_SIZE + 1, Number.NaN])(
    'rechaza un tamaño de lote inválido (%p) sin tocar la base',
    async (batchSize) => {
      const purger = new FakeExpiredTokenPurger({
        password_reset: 1,
        email_verification: 1,
        refresh: 1,
      });
      const useCase = new PurgeExpiredTokensUseCase(purger);

      await expect(useCase.execute({ batchSize })).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        statusCode: 422,
      });
      expect(purger.calls).toHaveLength(0);
    },
  );

  it.each([0, -3, 2.5, Number.NaN])(
    'rechaza un máximo de lotes inválido (%p) sin tocar la base',
    async (maxBatches) => {
      const purger = new FakeExpiredTokenPurger({
        password_reset: 1,
        email_verification: 1,
        refresh: 1,
      });
      const useCase = new PurgeExpiredTokensUseCase(purger);

      await expect(useCase.execute({ maxBatches })).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        statusCode: 422,
      });
      expect(purger.calls).toHaveLength(0);
    },
  );

  it('propaga el error del puerto: no lo traga', async () => {
    const failing: ExpiredTokenPurger = {
      purgeBatch: () => Promise.reject(new Error('conexión perdida')),
    };

    await expect(new PurgeExpiredTokensUseCase(failing).execute()).rejects.toThrow(
      'conexión perdida',
    );
  });
});
