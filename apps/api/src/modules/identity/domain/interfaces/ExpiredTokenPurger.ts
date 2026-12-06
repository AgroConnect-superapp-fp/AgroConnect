/**
 * Puerto de la purga de tokens vencidos (E4).
 *
 * Tres tablas acumulan tokens que ya no sirven: los refresh tokens, los de
 * recuperación de contraseña y los de verificación de correo. El puerto expone
 * UN lote por llamada: el caso de uso decide cuántos lotes ejecutar, así que la
 * política (tamaño, tope de lotes) vive en la aplicación y el SQL en la
 * infraestructura.
 */

/** Tipos de token que caducan y se pueden purgar. */
export type PurgeableTokenKind = 'password_reset' | 'email_verification' | 'refresh';

/** Criterios que fija la aplicación; el adaptador solo los traduce a consultas. */
export interface TokenPurgePolicy {
  /** Instante de referencia: un token vence cuando su `expira_en` es anterior. */
  readonly now: Date;
  /**
   * Cuánto tiempo se conserva, después de vencer, un refresh token revocado.
   * Es la ventana de auditoría de reuso: permite investigar un incidente de
   * robo de sesión días después de ocurrido.
   */
  readonly revokedRetentionMs: number;
}

export interface ExpiredTokenPurger {
  /**
   * Borra como máximo `limit` tokens de `kind` que ya cumplen la política y
   * devuelve cuántos borró. Un resultado menor que `limit` indica que no
   * quedan más para esta política.
   *
   * Reglas que debe respetar la implementación para los refresh tokens:
   * - un token revocado se conserva hasta `revokedRetentionMs` después de vencer;
   * - nunca se borra un token de una familia que aún tiene un token vigente
   *   (una sesión activa conserva su cadena de rotaciones).
   */
  purgeBatch(kind: PurgeableTokenKind, policy: TokenPurgePolicy, limit: number): Promise<number>;
}
