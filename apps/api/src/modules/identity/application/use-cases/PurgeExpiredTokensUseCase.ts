import { DomainError } from '../../../../shared/errors/errors';
import type {
  ExpiredTokenPurger,
  PurgeableTokenKind,
} from '../../domain/interfaces/ExpiredTokenPurger';

/** Filas por lote: acota la duración de cada transacción y los bloqueos. */
export const DEFAULT_PURGE_BATCH_SIZE = 1_000;

/**
 * Tope de lotes por tipo de token en una corrida (500.000 filas con el lote
 * por defecto). Evita que una corrida atrasada acapare la base: el resto se
 * borra en la siguiente ejecución.
 */
export const DEFAULT_PURGE_MAX_BATCHES = 500;

/** Un lote mayor que esto mantiene demasiado tiempo los bloqueos de fila. */
export const MAX_PURGE_BATCH_SIZE = 10_000;

/**
 * Cuánto se conserva un refresh token revocado después de vencer.
 *
 * Un token rotado o revocado que se presenta de nuevo es la señal de robo de
 * sesión (ADR-010); la fila es la evidencia. Siete días dan margen para
 * investigar un incidente sin dejar la tabla crecer sin límite.
 */
export const REVOKED_REFRESH_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export interface PurgeExpiredTokensOptions {
  readonly batchSize?: number;
  readonly maxBatches?: number;
  /** Instante de referencia; por defecto, el momento de la corrida. */
  readonly now?: Date;
}

export interface PurgeExpiredTokensReport {
  readonly passwordResetTokens: number;
  readonly emailVerificationTokens: number;
  readonly refreshTokens: number;
  readonly total: number;
  /** Lotes ejecutados en total (incluye el último, que puede venir incompleto). */
  readonly batches: number;
  /** `true` si se agotó `maxBatches` en algún tipo: pueden quedar tokens vencidos. */
  readonly truncated: boolean;
}

/** Orden de purga: primero los tokens de un solo uso, al final las sesiones. */
const PURGE_ORDER: readonly PurgeableTokenKind[] = [
  'password_reset',
  'email_verification',
  'refresh',
];

/**
 * Borra por lotes los tokens vencidos (E4).
 *
 * No se programa dentro de la aplicación: lo ejecuta un planificador externo
 * con `npm run purge:tokens` (ver docs/runbook-despliegue-postgres.md). El caso
 * de uso solo decide cuántos lotes correr y devuelve el recuento; qué se
 * conserva lo define el puerto (`ExpiredTokenPurger`).
 */
export class PurgeExpiredTokensUseCase {
  constructor(private readonly purger: ExpiredTokenPurger) {}

  async execute(options: PurgeExpiredTokensOptions = {}): Promise<PurgeExpiredTokensReport> {
    const batchSize = options.batchSize ?? DEFAULT_PURGE_BATCH_SIZE;
    const maxBatches = options.maxBatches ?? DEFAULT_PURGE_MAX_BATCHES;

    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_PURGE_BATCH_SIZE) {
      throw new DomainError(
        'VALIDATION_ERROR',
        `El tamaño de lote debe ser un entero entre 1 y ${MAX_PURGE_BATCH_SIZE}`,
        422,
      );
    }
    if (!Number.isInteger(maxBatches) || maxBatches < 1) {
      throw new DomainError(
        'VALIDATION_ERROR',
        'El máximo de lotes debe ser un entero positivo',
        422,
      );
    }

    // Un único «ahora» para toda la corrida: los lotes comparten el criterio.
    const policy = {
      now: options.now ?? new Date(),
      revokedRetentionMs: REVOKED_REFRESH_RETENTION_MS,
    };

    const deletedByKind = new Map<PurgeableTokenKind, number>();
    let batches = 0;
    let truncated = false;

    for (const kind of PURGE_ORDER) {
      let deletedForKind = 0;

      for (let batch = 1; batch <= maxBatches; batch += 1) {
        const deleted = await this.purger.purgeBatch(kind, policy, batchSize);
        batches += 1;
        deletedForKind += deleted;

        // Un lote incompleto indica que ya no quedan filas purgables.
        if (deleted < batchSize) {
          break;
        }
        if (batch === maxBatches) {
          truncated = true;
        }
      }

      deletedByKind.set(kind, deletedForKind);
    }

    const passwordResetTokens = deletedByKind.get('password_reset') ?? 0;
    const emailVerificationTokens = deletedByKind.get('email_verification') ?? 0;
    const refreshTokens = deletedByKind.get('refresh') ?? 0;

    return {
      passwordResetTokens,
      emailVerificationTokens,
      refreshTokens,
      total: passwordResetTokens + emailVerificationTokens + refreshTokens,
      batches,
      truncated,
    };
  }
}
