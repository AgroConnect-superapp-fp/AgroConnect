import { createLogger } from '../../../src/shared/logger/logger';
import { PinoNestLogger } from '../../../src/shared/logger/nest-logger.service';

/**
 * Pruebas con el logger REAL (misma configuración que producción: nivel,
 * redacción, `base`, marca de tiempo) escribiendo en memoria. Lo que se
 * comprueba es la línea que de verdad saldría por la salida estándar.
 */
function crearBanco() {
  const lineas: string[] = [];
  const destino = {
    write(linea: string): void {
      lineas.push(linea);
    },
  };
  const nest = new PinoNestLogger(createLogger({ destination: destino, level: 'trace' }));

  return {
    nest,
    lineas,
    unica: (): Record<string, unknown> => {
      expect(lineas).toHaveLength(1);
      // Dos claves `msg` en la misma línea no las detecta JSON.parse (gana la última).
      expect((lineas[0]?.match(/"msg":/g) ?? []).length).toBeLessThanOrEqual(1);
      return JSON.parse(lineas[0] ?? '{}') as Record<string, unknown>;
    },
  };
}

describe('PinoNestLogger (C12)', () => {
  it('escribe UNA línea con el mensaje de Nest como msg y su contexto real', () => {
    const { nest, unica } = crearBanco();

    nest.log('Mapped {/api/v1/auth/login, POST} route', 'RouterExplorer');

    const linea = unica();
    expect(linea).toMatchObject({
      level: 30,
      msg: 'Mapped {/api/v1/auth/login, POST} route',
      context: 'RouterExplorer',
      service: 'agroconnect-api',
    });
    // Antes: el contexto era siempre «nest» y el mensaje salía como «Nest».
    expect(linea['msg']).not.toBe('Nest');
    expect(linea['context']).not.toBe('nest');
    expect(linea).not.toHaveProperty('params');
  });

  it('exactamente un msg en la línea cruda (antes salían dos)', () => {
    const { nest, lineas } = crearBanco();

    nest.log('Nest application successfully started', 'NestApplication');

    expect(lineas).toHaveLength(1);
    expect(lineas[0]?.match(/"msg":/g)).toHaveLength(1);
  });

  it('omite el contexto cuando Nest no lo envía', () => {
    const { nest, unica } = crearBanco();

    nest.log('Starting Nest application...');

    const linea = unica();
    expect(linea['msg']).toBe('Starting Nest application...');
    expect(linea).not.toHaveProperty('context');
  });

  it.each([
    ['warn', 40],
    ['debug', 20],
    ['verbose', 20],
    ['fatal', 60],
  ] as const)('el método %s escribe el nivel %i de Pino', (metodo, nivel) => {
    const { nest, unica } = crearBanco();

    nest[metodo]('mensaje', 'Contexto');

    expect(unica()).toMatchObject({ level: nivel, msg: 'mensaje', context: 'Contexto' });
  });

  describe('error(mensaje, stack?, contexto?)', () => {
    const stack = 'Error: boom\n    at bootstrap (main.ts:8:9)';

    it('un argumento de texto sin forma de stack es el contexto', () => {
      const { nest, unica } = crearBanco();

      nest.error('Falló', 'MyService');

      const linea = unica();
      expect(linea).toMatchObject({ level: 50, msg: 'Falló', context: 'MyService' });
      expect(linea).not.toHaveProperty('stack');
    });

    it('un argumento con forma de stack es el stack', () => {
      const { nest, unica } = crearBanco();

      nest.error('Falló', stack);

      const linea = unica();
      expect(linea).toMatchObject({ level: 50, msg: 'Falló', stack });
      expect(linea).not.toHaveProperty('context');
    });

    it('con stack y contexto, cada uno en su lugar', () => {
      const { nest, unica } = crearBanco();

      nest.error('Falló', stack, 'MyService');

      expect(unica()).toMatchObject({ msg: 'Falló', stack, context: 'MyService' });
    });

    it('un Logger con contexto y sin stack envía [undefined, contexto]', () => {
      const { nest, unica } = crearBanco();

      nest.error('Falló', undefined, 'MyService');

      const linea = unica();
      expect(linea).toMatchObject({ msg: 'Falló', context: 'MyService' });
      expect(linea).not.toHaveProperty('stack');
    });

    it('un Error como mensaje se serializa en err y su mensaje pasa a msg', () => {
      const { nest, unica } = crearBanco();

      nest.error(new Error('boom'), undefined, 'ExceptionsHandler');

      const linea = unica();
      expect(linea).toMatchObject({ msg: 'boom', context: 'ExceptionsHandler' });
      expect(linea['err']).toMatchObject({ type: 'Error', message: 'boom' });
    });

    it('si el último argumento no es texto, no hay contexto ni stack', () => {
      const { nest, unica } = crearBanco();

      nest.error('Falló', { causa: 'x' }, { otra: 'y' });

      const linea = unica();
      expect(linea).not.toHaveProperty('context');
      expect(linea).not.toHaveProperty('stack');
      expect(linea['params']).toEqual([{ causa: 'x' }, { otra: 'y' }]);
    });
  });

  it('un mensaje que no es texto se escribe como data', () => {
    const { nest, unica } = crearBanco();

    nest.log({ ruta: '/health' }, 'RouterExplorer');

    const linea = unica();
    expect(linea).toMatchObject({ data: { ruta: '/health' }, context: 'RouterExplorer' });
    expect(linea).not.toHaveProperty('msg');
  });

  it('una llamada sin mensaje escribe solo el contexto', () => {
    const { nest, unica } = crearBanco();

    nest.log(undefined, 'Contexto');

    const linea = unica();
    expect(linea).toMatchObject({ context: 'Contexto' });
    expect(linea).not.toHaveProperty('msg');
  });

  it('los mensajes adicionales van en params', () => {
    const { nest, unica } = crearBanco();

    nest.log('principal', 'secundario', 'Contexto');

    expect(unica()).toMatchObject({
      msg: 'principal',
      context: 'Contexto',
      params: ['secundario'],
    });
  });

  it('conserva la redacción de datos personales del logger de producción', () => {
    const { nest, unica } = crearBanco();

    nest.log({ correo: 'a@example.com', password: 'Secreta123' }, 'Ctx');

    const linea = unica();
    expect(linea['data']).toEqual({ correo: '[REDACTED]', password: '[REDACTED]' });
    expect(JSON.stringify(linea)).not.toContain('a@example.com');
    expect(JSON.stringify(linea)).not.toContain('Secreta123');
  });

  it('sin logger inyectado usa el logger de la aplicación', () => {
    expect(() => new PinoNestLogger().log('sin destino propio', 'Ctx')).not.toThrow();
  });
});
