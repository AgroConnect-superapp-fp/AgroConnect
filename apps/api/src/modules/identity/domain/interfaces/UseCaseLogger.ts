/**
 * Puerto de registro de diagnóstico para los casos de uso.
 *
 * La capa de aplicación no puede importar el logger de la infraestructura
 * (regla de dependencia): recibe este puerto y el módulo le inyecta Pino. Un
 * `catch` que decide continuar (SPEC §9) debe dejar rastro por aquí.
 *
 * Nada de lo que se pase por este puerto puede incluir contraseñas, hashes,
 * tokens ni datos personales (SPEC §8): usa identificadores internos y
 * `summarizeError()` en lugar del error completo.
 */
export interface UseCaseLogger {
  warn(data: Record<string, unknown>, message: string): void;
  debug(data: Record<string, unknown>, message: string): void;
}
