import pino, { type DestinationStream, type Logger, type LoggerOptions } from 'pino';
import { env } from '../config/env';

/**
 * Logger estructurado Pino (SPEC §8).
 * Misma configuración que el backend legacy: mismas rutas redactadas
 * (nunca se registran contraseñas, tokens ni PII) y mismo `base`.
 */
const REDACTED_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'password',
  'passwordHash',
  '*.password',
  '*.passwordHash',
  '*.token',
  '*.refreshToken',
  'correo',
  '*.correo',
  'email',
  '*.email',
  'celular',
  '*.celular',
  'phone',
  '*.phone',
  'documento',
  '*.documento',
  'document',
  '*.document',
];

export interface CreateLoggerOptions {
  /**
   * Destino de las líneas (por defecto la salida estándar, o `pino-pretty` en
   * desarrollo). Existe para que las pruebas lean lo que realmente se escribe.
   */
  readonly destination?: DestinationStream;
  /** Nivel mínimo; por defecto `LOG_LEVEL`. */
  readonly level?: string;
}

/**
 * Crea un logger con la configuración de producción (nivel, redacción,
 * `base` y marca de tiempo). `logger` es la instancia única de la aplicación;
 * esta función se exporta para poder probar el formato REAL de las líneas.
 */
export function createLogger(options: CreateLoggerOptions = {}): Logger {
  const config: LoggerOptions = {
    level: options.level ?? env.LOG_LEVEL,
    redact: {
      paths: REDACTED_PATHS,
      censor: '[REDACTED]',
    },
    base: {
      service: 'agroconnect-api',
      environment: env.NODE_ENV,
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  };

  if (options.destination) {
    // Un destino explícito y `transport` son excluyentes en pino.
    return pino(config, options.destination);
  }

  return pino({
    ...config,
    transport:
      env.NODE_ENV === 'development'
        ? {
            target: 'pino-pretty',
            options: {
              colorize: true,
              translateTime: 'SYS:HH:MM:ss',
              ignore: 'pid,hostname,service,environment',
            },
          }
        : undefined,
  });
}

export const logger = createLogger();
