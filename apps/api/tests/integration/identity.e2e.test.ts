import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { PrismaService } from '../../src/prisma/prisma.service';
import { markEmailVerified, registerPayload, unique } from '../helpers/identityE2E';

/** Tope de espera de un correo y pausa entre lecturas del directorio de correos. */
const MAIL_TIMEOUT_MS = 5_000;
const MAIL_POLL_INTERVAL_MS = 25;

/**
 * Prueba e2e del módulo de identidad contra la base de datos real.
 *
 * A diferencia de la e2e de `/health`, aquí SÍ se usa el `PrismaService` real:
 * el registro, el login y la rotación de tokens persisten en PostgreSQL.
 * Requiere `agroconnect_test` con las migraciones aplicadas.
 */
describe('Identity (e2e)', () => {
  let app: NestExpressApplication;
  let server: Server;

  /**
   * Busca en `dir` el correo más reciente de tipo `kind` dirigido a `correo` y
   * devuelve el valor de `param` de su enlace (o `undefined` si aún no existe).
   */
  const findTokenInMail = async (
    dir: string,
    kind: string,
    param: string,
    correo: string,
  ): Promise<string | undefined> => {
    let files: string[];
    try {
      files = await readdir(dir);
    } catch (error) {
      // El directorio aparece con el primer correo que se escribe.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return undefined;
      }
      throw error;
    }

    const newestFirst = files
      .filter((file) => file.endsWith(`-${kind}.txt`))
      .sort()
      .reverse();

    for (const file of newestFirst) {
      const content = await readFile(join(dir, file), 'utf8');
      // La primera línea de cada correo es `Para: <destinatario>`.
      if (content.split('\n', 1)[0] !== `Para: ${correo}`) {
        continue;
      }

      const match = new RegExp(`${param}=([a-f0-9]+)`).exec(content);
      if (match?.[1]) {
        return match[1];
      }
    }

    return undefined;
  };

  /**
   * Espera el correo de `kind` dirigido a `correo` y extrae el token de su enlace.
   *
   * `MAIL_DIR` es un directorio compartido entre pruebas y corridas, y el
   * registro envía el correo de verificación sin esperarlo: el archivo puede
   * aparecer después de la respuesta. Por eso no se toma «el último archivo»:
   * se filtra por destinatario y se sondea hasta un tope.
   */
  const readTokenFromMail = async (
    kind: string,
    param: string,
    correo: string,
  ): Promise<string> => {
    const dir = process.env.MAIL_DIR ?? '/tmp/agroconnect-mails-test';
    const deadline = Date.now() + MAIL_TIMEOUT_MS;

    for (;;) {
      const token = await findTokenInMail(dir, kind, param, correo);
      if (token !== undefined) {
        return token;
      }
      if (Date.now() >= deadline) {
        throw new Error(`No llegó el correo de ${kind} para ${correo} en ${MAIL_TIMEOUT_MS} ms`);
      }
      await new Promise((resolve) => setTimeout(resolve, MAIL_POLL_INTERVAL_MS));
    }
  };

  /** D5: el registro no emite sesión; la prueba marca el correo como verificado. */
  const verifyUser = (email: string): Promise<void> =>
    markEmailVerified(app.get(PrismaService), email);

  // La aplicación se levanta de nuevo en cada prueba: el storage del throttler
  // es en memoria y, de este modo, cada caso parte del límite intacto (el 429
  // queda así determinado y no depende del orden de ejecución).
  beforeEach(async () => {
    if (app) {
      await app.close();
    }

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'health/ready'] });
    await app.init();
    server = app.getHttpServer() as Server;
  });

  afterAll(async () => {
    await app.close();
  });

  it('registra un usuario sin emitir sesión hasta verificar el correo', async () => {
    const payload = registerPayload();

    const response = await request(server).post('/api/v1/auth/register').send(payload);

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      success: true,
      message: 'Registro exitoso. Revisa tu correo para verificar la cuenta.',
      data: {
        usuario: { correo: payload.correo, rol: 'productor' },
      },
    });
    // Cookie-only puro: el cuerpo NUNCA debe exponer los tokens a JavaScript.
    expect(response.body.data).not.toHaveProperty('tokens');

    const cookies = response.headers['set-cookie'] as unknown as string[] | undefined;
    expect(cookies ?? []).toHaveLength(0);
  });

  it('registra un transportista y persiste su perfil de vehículo', async () => {
    const prisma = app.get(PrismaService);

    /**
     * Elige una placa libre antes de registrar.
     *
     * La base de datos de pruebas arrastra datos de corridas anteriores y el
     * espacio `TRA###` (900 combinaciones) provoca colisiones intermitentes en
     * la restricción única `transporter_profiles_placa_key`. Se usa el formato
     * `ABC12D` (26 000 combinaciones) y se consulta la base para evitar el
     * fallo sin borrar datos ajenos a la prueba.
     */
    const freePlaca = async (): Promise<string> => {
      const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

      for (let attempt = 0; attempt < 50; attempt += 1) {
        const digits = String(Math.floor(Math.random() * 100)).padStart(2, '0');
        const letter = letters[Math.floor(Math.random() * letters.length)];
        const candidate = `TRA${digits}${letter}`;
        const existing = await prisma.transporterProfile.findUnique({
          where: { plate: candidate },
        });

        if (!existing) {
          return candidate;
        }
      }

      throw new Error('No se encontró una placa libre en la base de datos de pruebas');
    };

    const payload = registerPayload({
      rol: 'transportista',
      finca: undefined,
      transportista: {
        tipoVehiculo: 'camion',
        placa: await freePlaca(),
        capacidadKg: 3500,
        cobertura: ['Armenia', 'Salento'],
        cadenaFrio: true,
        soatVence: '2027-12-31',
        licenciaVence: '2027-12-31',
      },
    });

    const response = await request(server).post('/api/v1/auth/register').send(payload);
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      success: true,
      data: { usuario: { rol: 'transportista' } },
    });

    const profile = await prisma.transporterProfile.findUnique({
      where: { userId: response.body.data.usuario.id as string },
    });
    expect(profile).toMatchObject({
      vehicleType: 'camion',
      capacityKg: 3500,
      coldChain: true,
      coverageMunicipalities: ['Armenia', 'Salento'],
    });
  });

  it('rechaza con 409 un correo ya registrado', async () => {
    const payload = registerPayload();
    const first = await request(server).post('/api/v1/auth/register').send(payload);
    expect(first.status).toBe(201);

    const second = await request(server)
      .post('/api/v1/auth/register')
      .send(registerPayload({ correo: payload.correo }));

    expect(second.status).toBe(409);
    expect(second.body).toMatchObject({ success: false, error: { code: 'EMAIL_ALREADY_EXISTS' } });
  });

  it('rechaza con 422 el auto-registro de administrador (lo bloquea el contrato compartido)', async () => {
    const response = await request(server)
      .post('/api/v1/auth/register')
      .send(registerPayload({ rol: 'administrador' }));

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });
  });

  it('rechaza con 401 unas credenciales inválidas', async () => {
    const response = await request(server)
      .post('/api/v1/auth/login')
      .send({ correo: 'nadie@agroconnect.co', password: 'ClaveIncorrecta1' });

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ success: false, error: { code: 'INVALID_CREDENTIALS' } });
  });

  it('renueva la sesión con el token leído de la cookie httpOnly', async () => {
    const agent = request.agent(server);
    const payload = registerPayload();

    const registered = await agent.post('/api/v1/auth/register').send(payload);
    expect(registered.status).toBe(201);
    await verifyUser(payload.correo as string);

    const login = await agent
      .post('/api/v1/auth/login')
      .send({ correo: payload.correo, password: 'ClaveSegura1' });
    expect(login.status).toBe(200);

    // Sin refreshToken en el cuerpo: el interceptor lo toma de la cookie.
    const refreshed = await agent.post('/api/v1/auth/refresh').send({});

    expect(refreshed.status).toBe(200);
    expect(refreshed.body).toMatchObject({ success: true, message: 'Token renovado' });
    expect(refreshed.body.data.usuario).toBeDefined();
    expect(refreshed.body.data).not.toHaveProperty('tokens');
  });

  it('cierra la sesión y limpia las cookies', async () => {
    const agent = request.agent(server);
    const payload = registerPayload();

    const registered = await agent.post('/api/v1/auth/register').send(payload);
    expect(registered.status).toBe(201);
    await verifyUser(payload.correo as string);

    const login = await agent
      .post('/api/v1/auth/login')
      .send({ correo: payload.correo, password: 'ClaveSegura1' });
    expect(login.status).toBe(200);

    const loggedOut = await agent.post('/api/v1/auth/logout').send({});

    expect(loggedOut.status).toBe(204);

    const cookies = loggedOut.headers['set-cookie'] as unknown as string[] | undefined;
    expect(cookies?.some((cookie) => cookie.includes('access_token='))).toBe(true);
    // Express revoca la cookie con `Expires` en el pasado (no usa Max-Age).
    expect(cookies?.some((cookie) => cookie.includes('Expires=Thu, 01 Jan 1970'))).toBe(true);
  });

  it('limita los intentos y responde 429 con el cuerpo esperado', async () => {
    const credentials = { correo: `intentos.${unique()}@agroconnect.co`, password: 'ClaveSegura1' };

    let sawRateLimit = false;
    for (let attempt = 0; attempt < 12 && !sawRateLimit; attempt += 1) {
      const response = await request(server).post('/api/v1/auth/login').send(credentials);
      if (response.status === 429) {
        sawRateLimit = true;
        expect(response.body).toMatchObject({
          success: false,
          error: {
            code: 'RATE_LIMITED',
            message: 'Demasiados intentos. Intente de nuevo más tarde.',
          },
        });
      }
    }

    expect(sawRateLimit).toBe(true);
  });
  it('responde 202 al solicitar el restablecimiento de contraseña', async () => {
    const payload = registerPayload();

    const registered = await request(server).post('/api/v1/auth/register').send(payload);
    expect(registered.status).toBe(201);

    const response = await request(server)
      .post('/api/v1/auth/forgot-password')
      .send({ correo: payload.correo });

    expect(response.status).toBe(202);
    expect(response.body).toMatchObject({
      success: true,
      message:
        'Si el correo está registrado, recibirás instrucciones para restablecer tu contraseña',
    });
  });

  it('responde 202 también si el correo no está registrado (no revela información)', async () => {
    const response = await request(server)
      .post('/api/v1/auth/forgot-password')
      .send({ correo: `nadie.${unique()}@agroconnect.co` });

    expect(response.status).toBe(202);
    expect(response.body).toMatchObject({ success: true });
  });

  it('responde 202 al reenviar el correo de verificación', async () => {
    const payload = registerPayload();

    const registered = await request(server).post('/api/v1/auth/register').send(payload);
    expect(registered.status).toBe(201);

    const response = await request(server)
      .post('/api/v1/auth/resend-verification')
      .send({ correo: payload.correo });

    expect(response.status).toBe(202);
    expect(response.body).toMatchObject({ success: true });
  });

  it('rechaza con 401 un enlace de restablecimiento inválido', async () => {
    const response = await request(server)
      .post('/api/v1/auth/reset-password')
      .send({ token: 'token-inexistente', password: 'NuevaClaveSegura1' });

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ success: false, error: { code: 'TOKEN_INVALID' } });
  });

  it('rechaza con 401 un enlace de verificación inválido', async () => {
    const response = await request(server)
      .post('/api/v1/auth/verify-email')
      .send({ token: 'token-inexistente' });

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ success: false, error: { code: 'TOKEN_INVALID' } });
  });
  it('restablece la contraseña con el token recibido por correo y permite iniciar sesión', async () => {
    const payload = registerPayload();
    expect((await request(server).post('/api/v1/auth/register').send(payload)).status).toBe(201);

    const forgot = await request(server)
      .post('/api/v1/auth/forgot-password')
      .send({ correo: payload.correo });
    expect(forgot.status).toBe(202);

    const token = await readTokenFromMail('password-reset', 'resetToken', payload.correo as string);

    const reset = await request(server)
      .post('/api/v1/auth/reset-password')
      .send({ token, password: 'NuevaClaveSegura2' });
    expect(reset.status).toBe(200);
    expect(reset.body).toMatchObject({
      success: true,
      message: 'Contraseña actualizada correctamente',
    });

    await verifyUser(payload.correo as string);

    const login = await request(server)
      .post('/api/v1/auth/login')
      .send({ correo: payload.correo, password: 'NuevaClaveSegura2' });
    expect(login.status).toBe(200);

    const loginConClaveVieja = await request(server)
      .post('/api/v1/auth/login')
      .send({ correo: payload.correo, password: 'ClaveSegura1' });
    expect(loginConClaveVieja.status).toBe(401);
  });

  it('verifica el correo con el token recibido y no admite reutilizarlo', async () => {
    const payload = registerPayload();
    const correo = payload.correo as string;
    expect((await request(server).post('/api/v1/auth/register').send(payload)).status).toBe(201);

    // Antes de verificar, la cuenta recién registrada no tiene el correo verificado.
    const prisma = app.get(PrismaService);
    const antes = await prisma.user.findUniqueOrThrow({ where: { email: correo } });
    expect(antes.emailVerifiedAt).toBeNull();

    const token = await readTokenFromMail('email-verification', 'verifyToken', correo);

    const verified = await request(server).post('/api/v1/auth/verify-email').send({ token });
    expect(verified.status).toBe(200);
    expect(verified.body).toMatchObject({
      success: true,
      message: 'Correo verificado correctamente',
    });

    // El token pertenecía a esta cuenta: queda verificada en la base de datos.
    const despues = await prisma.user.findUniqueOrThrow({ where: { email: correo } });
    expect(despues.emailVerifiedAt).toBeInstanceOf(Date);

    // El token es de un solo uso: al reutilizarlo debe rechazarse.
    const reutilizado = await request(server).post('/api/v1/auth/verify-email').send({ token });
    expect(reutilizado.status).toBe(401);
    expect(reutilizado.body).toMatchObject({ success: false, error: { code: 'TOKEN_INVALID' } });
  });
  it('rechaza con 409 un documento ya registrado', async () => {
    const payload = registerPayload();
    expect((await request(server).post('/api/v1/auth/register').send(payload)).status).toBe(201);

    const segundo = await request(server)
      .post('/api/v1/auth/register')
      .send(registerPayload({ documento: payload.documento }));

    expect(segundo.status).toBe(409);
    expect(segundo.body).toMatchObject({
      success: false,
      error: { code: 'DOCUMENT_ALREADY_EXISTS' },
    });
  });

  it('rechaza con 409 un celular ya registrado', async () => {
    const payload = registerPayload();
    expect((await request(server).post('/api/v1/auth/register').send(payload)).status).toBe(201);

    const segundo = await request(server)
      .post('/api/v1/auth/register')
      .send(registerPayload({ celular: payload.celular }));

    expect(segundo.status).toBe(409);
    expect(segundo.body).toMatchObject({ success: false, error: { code: 'PHONE_ALREADY_EXISTS' } });
  });
});
