import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { envSchema, parseEnv } from '../../../src/shared/config/env';
import { parseDurationToSeconds } from '../../../src/modules/identity/infrastructure/services/JwtTokenService';

const MINIMO_VALIDO = {
  DATABASE_URL: 'postgresql://agroconnect:agroconnect_dev@localhost:5434/agroconnect_test',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
};

describe('configuración de entorno', () => {
  it('aplica los valores por defecto que usa el backend legacy', () => {
    const env = parseEnv(MINIMO_VALIDO);

    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(4000);
    expect(env.DATABASE_SCHEMA).toBe('public');
    expect(env.JWT_ACCESS_EXPIRES_IN).toBe('15m');
    expect(env.JWT_REFRESH_EXPIRES_IN).toBe('7d');
    expect(env.RATE_LIMIT_WINDOW_MS).toBe(900_000);
    expect(env.RATE_LIMIT_MAX_ATTEMPTS).toBe(5);
    expect(env.TRUST_PROXY).toBe(0);
    expect(env.LOG_LEVEL).toBe('info');
  });

  it('convierte a número los valores que llegan como texto', () => {
    const env = parseEnv({
      ...MINIMO_VALIDO,
      PORT: '4100',
      TRUST_PROXY: '1',
      RATE_LIMIT_MAX_ATTEMPTS: '30',
    });

    expect(env.PORT).toBe(4100);
    expect(env.TRUST_PROXY).toBe(1);
    expect(env.RATE_LIMIT_MAX_ATTEMPTS).toBe(30);
  });

  it('enumera los problemas cuando falta una variable obligatoria', () => {
    expect(() => parseEnv({})).toThrow(/DATABASE_URL/);
    expect(() => parseEnv({})).toThrow(/JWT_ACCESS_SECRET/);
    expect(() => parseEnv({})).toThrow(/JWT_REFRESH_SECRET/);
  });

  it('rechaza secretos de menos de 32 caracteres', () => {
    expect(() =>
      parseEnv({ ...MINIMO_VALIDO, JWT_ACCESS_SECRET: 'corto' }),
    ).toThrow(/al menos 32 caracteres/);
  });

  it('exige SMTP_HOST en producción (D5)', () => {
    expect(() =>
      parseEnv({
        ...MINIMO_VALIDO,
        NODE_ENV: 'production',
        SMTP_HOST: '',
        CORS_ORIGIN: 'https://app.example.com',
      }),
    ).toThrow(/SMTP_HOST/);

    expect(() =>
      parseEnv({
        ...MINIMO_VALIDO,
        NODE_ENV: 'production',
        SMTP_HOST: 'smtp.example.com',
        CORS_ORIGIN: 'https://app.example.com',
      }),
    ).not.toThrow();
  });

  it('permite no tener SMTP en desarrollo y pruebas', () => {
    expect(() => parseEnv({ ...MINIMO_VALIDO, NODE_ENV: 'test' })).not.toThrow();
  });

  it('rechaza un NODE_ENV desconocido', () => {
    expect(() => parseEnv({ ...MINIMO_VALIDO, NODE_ENV: 'produccion' })).toThrow();
  });

  it('rechaza un APP_BASE_URL que no es URL', () => {
    expect(() => parseEnv({ ...MINIMO_VALIDO, APP_BASE_URL: 'no-es-una-url' })).toThrow();
  });

  it('rechaza un CORS_ORIGIN con comodines', () => {
    expect(() => parseEnv({ ...MINIMO_VALIDO, CORS_ORIGIN: '*' })).toThrow(/comodines/);
    expect(() =>
      parseEnv({ ...MINIMO_VALIDO, CORS_ORIGIN: 'https://app.example.com,*' }),
    ).toThrow(/comodines/);
  });

  it('rechaza un origen CORS que no es una URL absoluta', () => {
    expect(() => parseEnv({ ...MINIMO_VALIDO, CORS_ORIGIN: 'app.example.com' })).toThrow(
      /URL absoluta/,
    );
  });

  it('exige https:// en los orígenes CORS de producción', () => {
    expect(() =>
      parseEnv({
        ...MINIMO_VALIDO,
        NODE_ENV: 'production',
        SMTP_HOST: 'smtp.example.com',
        CORS_ORIGIN: 'http://app.example.com',
      }),
    ).toThrow(/https:\/\//);

    expect(() =>
      parseEnv({
        ...MINIMO_VALIDO,
        NODE_ENV: 'production',
        SMTP_HOST: 'smtp.example.com',
        CORS_ORIGIN: 'https://app.example.com',
      }),
    ).not.toThrow();
  });

  it('expone la lista de orígenes CORS ya normalizada', () => {
    const env = parseEnv({
      ...MINIMO_VALIDO,
      CORS_ORIGIN: 'https://app.example.com, https://admin.example.com',
    });

    expect(env.CORS_ORIGINS).toEqual([
      'https://app.example.com',
      'https://admin.example.com',
    ]);
  });

  it('exige que los secretos de acceso y de refresh sean distintos', () => {
    expect(() =>
      parseEnv({
        ...MINIMO_VALIDO,
        JWT_ACCESS_SECRET: 'secreto'.repeat(6),
        JWT_REFRESH_SECRET: 'secreto'.repeat(6),
      }),
    ).toThrow(/deben ser distintos/);
  });

  it('expone el esquema para reutilizarlo en otros puntos', () => {
    const resultado = envSchema.safeParse(MINIMO_VALIDO);
    expect(resultado.success).toBe(true);
  });
});

describe('expiración de los JWT (L9)', () => {
  it.each(['30s', '15m', '2h', '7d'])('acepta la duración %j en las dos variables', (valor) => {
    const env = parseEnv({
      ...MINIMO_VALIDO,
      JWT_ACCESS_EXPIRES_IN: valor,
      JWT_REFRESH_EXPIRES_IN: valor,
    });

    expect(env.JWT_ACCESS_EXPIRES_IN).toBe(valor);
    expect(env.JWT_REFRESH_EXPIRES_IN).toBe(valor);
  });

  it('normaliza los espacios alrededor del valor', () => {
    const env = parseEnv({ ...MINIMO_VALIDO, JWT_ACCESS_EXPIRES_IN: ' 15m ' });

    expect(env.JWT_ACCESS_EXPIRES_IN).toBe('15m');
  });

  it.each(['15min', '15', 'm', '1.5h', '-5m', '15 m', '1w', ''])(
    'rechaza al arrancar la duración %j (antes fallaba en el primer login)',
    (valor) => {
      expect(() => parseEnv({ ...MINIMO_VALIDO, JWT_ACCESS_EXPIRES_IN: valor })).toThrow(
        /JWT_ACCESS_EXPIRES_IN: Usa el formato <número><s\|m\|h\|d>/,
      );
      expect(() => parseEnv({ ...MINIMO_VALIDO, JWT_REFRESH_EXPIRES_IN: valor })).toThrow(
        /JWT_REFRESH_EXPIRES_IN: Usa el formato <número><s\|m\|h\|d>/,
      );
    },
  );

  it.each(['0s', '0m', '00d'])('rechaza la duración nula %j: el token nacería vencido', (valor) => {
    expect(() => parseEnv({ ...MINIMO_VALIDO, JWT_ACCESS_EXPIRES_IN: valor })).toThrow(
      /mayor que cero/,
    );
  });

  it('el patrón del entorno y el de JwtTokenService coinciden (misma regex)', () => {
    const muestras = ['30s', '15m', '2h', '7d', '15min', '15', '1.5h', '15 m', '1w', '-5m', 'm'];

    for (const muestra of muestras) {
      const aceptaElEntorno = envSchema.safeParse({
        ...MINIMO_VALIDO,
        JWT_ACCESS_EXPIRES_IN: muestra,
      }).success;
      let aceptaElServicio = true;
      try {
        parseDurationToSeconds(muestra);
      } catch {
        aceptaElServicio = false;
      }

      expect({ muestra, aceptaElEntorno }).toEqual({ muestra, aceptaElEntorno: aceptaElServicio });
    }
  });
});

describe('DATABASE_SCHEMA (A6)', () => {
  it.each(['public', 'agroconnect', '_privado', 'app_v2'])('acepta el schema %j', (schema) => {
    expect(parseEnv({ ...MINIMO_VALIDO, DATABASE_SCHEMA: schema }).DATABASE_SCHEMA).toBe(schema);
  });

  it.each([
    '',
    'Agroconnect',
    'agro-connect',
    '1agro',
    'agro connect',
    'agro.connect',
    'agro"; DROP SCHEMA public CASCADE; --',
    'a'.repeat(64),
  ])('rechaza el schema %j porque se interpola entre comillas en search_path', (schema) => {
    expect(() => parseEnv({ ...MINIMO_VALIDO, DATABASE_SCHEMA: schema })).toThrow(
      /DATABASE_SCHEMA/,
    );
  });
});

describe('DATABASE_SSL_CA (B14)', () => {
  let directorio: string;
  let caValida: string;

  beforeAll(() => {
    directorio = mkdtempSync(path.join(os.tmpdir(), 'agroconnect-env-ca-'));
    caValida = path.join(directorio, 'ca.crt');
    writeFileSync(
      caValida,
      '-----BEGIN CERTIFICATE-----\nMIIBprueba\n-----END CERTIFICATE-----\n',
    );
  });

  afterAll(() => {
    rmSync(directorio, { recursive: true, force: true });
  });

  it('es opcional: sin la variable, o vacía, nada cambia', () => {
    expect(parseEnv(MINIMO_VALIDO).DATABASE_SSL_CA).toBeUndefined();
    expect(parseEnv({ ...MINIMO_VALIDO, DATABASE_SSL_CA: '' }).DATABASE_SSL_CA).toBeUndefined();
    expect(parseEnv({ ...MINIMO_VALIDO, DATABASE_SSL_CA: '   ' }).DATABASE_SSL_CA).toBeUndefined();
  });

  it('acepta la ruta de un certificado PEM legible', () => {
    expect(parseEnv({ ...MINIMO_VALIDO, DATABASE_SSL_CA: ` ${caValida} ` }).DATABASE_SSL_CA).toBe(
      caValida,
    );
  });

  it('rechaza al arrancar una ruta inexistente', () => {
    expect(() =>
      parseEnv({ ...MINIMO_VALIDO, DATABASE_SSL_CA: path.join(directorio, 'falta.crt') }),
    ).toThrow(/DATABASE_SSL_CA: el archivo ".*falta\.crt" no existe/);
  });

  it('rechaza un archivo que no es un certificado y no revela su contenido', () => {
    const otro = path.join(directorio, 'otro.txt');
    writeFileSync(otro, 'CONTENIDO-SECRETO');

    expect(() => parseEnv({ ...MINIMO_VALIDO, DATABASE_SSL_CA: otro })).toThrow(
      /no contiene un certificado PEM/,
    );
    expect(() => parseEnv({ ...MINIMO_VALIDO, DATABASE_SSL_CA: otro })).not.toThrow(
      /CONTENIDO-SECRETO/,
    );
  });
});
