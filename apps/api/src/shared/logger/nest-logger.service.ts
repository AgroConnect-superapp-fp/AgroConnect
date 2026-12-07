import { Inject, Injectable, Optional, type LoggerService } from '@nestjs/common';
import type { Logger as PinoLogger } from 'pino';
import { logger } from './logger';

/**
 * Token opcional para sustituir el logger de destino (las pruebas inyectan uno
 * con un destino en memoria). En la aplicación no se registra y se usa
 * `logger`.
 */
export const NEST_LOG_TARGET = Symbol('NEST_LOG_TARGET');

type PinoLevel = 'fatal' | 'error' | 'warn' | 'info' | 'debug';

interface ParsedNestLog {
  readonly messages: unknown[];
  readonly context?: string;
  readonly stack?: string;
}

/** Una cadena con un salto de línea y un marco `at ...:l:c` es un stack trace. */
const STACK_FORMAT = /^(.)+\n\s+at .+:\d+:\d+/;

/**
 * Separa el contexto del resto de argumentos igual que el `ConsoleLogger` de
 * Nest: el último argumento, si es texto, es el contexto (`'RouterExplorer'`).
 */
function splitContext(args: unknown[]): { messages: unknown[]; context?: string } {
  if (args.length <= 1) {
    return { messages: args };
  }
  const last = args[args.length - 1];
  return typeof last === 'string'
    ? { messages: args.slice(0, -1), context: last }
    : { messages: args };
}

/**
 * Interpreta los argumentos de `error()`: `(mensaje, stack?, contexto?)`.
 * Con un solo argumento extra puede ser el stack o el contexto; Nest los
 * distingue por la forma del texto.
 */
function parseErrorArguments(args: unknown[]): ParsedNestLog {
  const second = args[1];
  if (args.length === 2 && typeof second === 'string' && STACK_FORMAT.test(second)) {
    return { messages: [args[0]], stack: second };
  }

  const { messages, context } = splitContext(args);
  if (messages.length <= 1) {
    return { messages, context };
  }
  const last = messages[messages.length - 1];
  if (typeof last !== 'string' && last !== undefined) {
    return { messages, context };
  }
  return { messages: messages.slice(0, -1), context, stack: last };
}

/**
 * Puente entre el logger interno de NestJS y Pino (SPEC §8).
 *
 * Evita `console.log` en producción: NestJS escribe sus mensajes de arranque
 * y de ciclo de vida a través de esta clase, que los delega a Pino con el
 * mismo formato estructurado del resto de la API.
 *
 * Cada llamada produce UNA línea: el mensaje de Nest es el `msg` de Pino y el
 * contexto de Nest (`RouterExplorer`, `NestFactory`...) va en `context`. Antes
 * el mensaje viajaba dos veces (un `msg` dentro del objeto y otro como texto
 * `'Nest'`) y el contexto era siempre «nest».
 */
@Injectable()
export class PinoNestLogger implements LoggerService {
  private readonly target: PinoLogger;

  constructor(@Optional() @Inject(NEST_LOG_TARGET) target?: PinoLogger) {
    this.target = target ?? logger;
  }

  log(message: unknown, ...optionalParams: unknown[]): void {
    this.write('info', splitContext([message, ...optionalParams]));
  }

  error(message: unknown, ...optionalParams: unknown[]): void {
    this.write('error', parseErrorArguments([message, ...optionalParams]));
  }

  warn(message: unknown, ...optionalParams: unknown[]): void {
    this.write('warn', splitContext([message, ...optionalParams]));
  }

  debug(message: unknown, ...optionalParams: unknown[]): void {
    this.write('debug', splitContext([message, ...optionalParams]));
  }

  verbose(message: unknown, ...optionalParams: unknown[]): void {
    this.write('debug', splitContext([message, ...optionalParams]));
  }

  fatal(message: unknown, ...optionalParams: unknown[]): void {
    this.write('fatal', splitContext([message, ...optionalParams]));
  }

  private write(level: PinoLevel, parsed: ParsedNestLog): void {
    const [first, ...extra] = parsed.messages;
    const fields: Record<string, unknown> = {};

    if (parsed.context !== undefined) {
      fields['context'] = parsed.context;
    }
    if (parsed.stack !== undefined) {
      fields['stack'] = parsed.stack;
    }
    if (extra.length > 0) {
      fields['params'] = extra;
    }

    if (typeof first === 'string') {
      this.target[level](fields, first);
    } else if (first instanceof Error) {
      fields['err'] = first;
      this.target[level](fields, first.message);
    } else if (first !== undefined) {
      fields['data'] = first;
      this.target[level](fields);
    } else {
      this.target[level](fields);
    }
  }
}
