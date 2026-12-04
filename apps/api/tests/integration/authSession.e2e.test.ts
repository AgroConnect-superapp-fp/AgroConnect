import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { PrismaService } from '../../src/prisma/prisma.service';
import { cookieAttributes, cookieValue, findSetCookie, setCookieHeaders } from '../helpers/cookies';
import {
  createTestApp,
  createTokenService,
  markEmailVerified,
  registerPayload,
} from '../helpers/identityE2E';

/**
 * Sesión de autenticación por HTTP contra PostgreSQL real.
 *
 * Cubre el login (con y sin correo verificado), la rotación del refresh por
 * cookie con revocación de la familia al reutilizar un token ya rotado, y la
 * revocación del refresh al cerrar sesión. La sesión viaja solo en cookies
 * `httpOnly`: el cuerpo de las respuestas nunca debe llevar tokens.
 */
describe('Sesión de autenticación (e2e)', () => {
  let app: NestExpressApplication;
  let server: Server;
  let prisma: PrismaService;

  const tokenService = createTokenService();
  const registeredIds: string[] = [];

  // App nueva por prueba: el throttler guarda sus contadores en memoria y cada
  // caso debe partir con el límite de intentos de login intacto.
  beforeEach(async () => {
    ({ app, server } = await createTestApp());
    prisma = app.get(PrismaService);
  });

  // Los usuarios registrados se eliminan al terminar (sus refresh tokens y
  // perfiles caen en cascada) para no acumular datos en la base de pruebas.
  afterEach(async () => {
    await prisma.user.deleteMany({ where: { id: { in: registeredIds.splice(0) } } });
    await app.close();
  });

  interface RegisteredUser {
    id: string;
    correo: string;
    password: string;
  }

  /** Registra un productor por la API real; `verified` marca el correo como verificado. */
  const registerUser = async (options: { verified: boolean }): Promise<RegisteredUser> => {
    const payload = registerPayload();
    const registered = await request(server).post('/api/v1/auth/register').send(payload);
    expect(registered.status).toBe(201);

    const id = registered.body.data.usuario.id as string;
    registeredIds.push(id);

    const correo = payload.correo as string;
    if (options.verified) {
      await markEmailVerified(prisma, correo);
    }

    return { id, correo, password: payload.password as string };
  };

  const login = (user: RegisteredUser) =>
    request(server)
      .post('/api/v1/auth/login')
      .send({ correo: user.correo, password: user.password });

  /** Envía el refresh token como lo haría el navegador: solo en la cookie. */
  const refreshWith = (refreshToken: string) =>
    request(server)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `refresh_token=${refreshToken}`)
      .send({});

  it('rechaza con 403 EMAIL_NOT_VERIFIED el login con el correo sin verificar y no emite cookies', async () => {
    const user = await registerUser({ verified: false });

    const response = await login(user);

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({
      success: false,
      error: { code: 'EMAIL_NOT_VERIFIED' },
    });
    expect(setCookieHeaders(response)).toEqual([]);

    // Tampoco se persiste un refresh token para la cuenta sin verificar.
    expect(await prisma.refreshToken.count({ where: { userId: user.id } })).toBe(0);
  });

  it('inicia sesión con 200, sin tokens en el cuerpo y con cookies de sesión HttpOnly', async () => {
    const user = await registerUser({ verified: true });

    const response = await login(user);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      success: true,
      message: 'Inicio de sesión exitoso',
      data: {
        usuario: { id: user.id, correo: user.correo, rol: 'productor', verificado: true },
      },
    });

    const accessLine = findSetCookie(response, 'access_token');
    const refreshLine = findSetCookie(response, 'refresh_token');
    expect(accessLine).toBeDefined();
    expect(refreshLine).toBeDefined();
    expect(cookieAttributes(accessLine as string)).toEqual(
      expect.arrayContaining(['HttpOnly', 'Path=/api/v1']),
    );
    expect(cookieAttributes(refreshLine as string)).toEqual(
      expect.arrayContaining(['HttpOnly', 'Path=/api/v1/auth']),
    );

    // Cookie-only: ningún token puede aparecer en el cuerpo de la respuesta.
    const accessToken = cookieValue(response, 'access_token');
    const refreshToken = cookieValue(response, 'refresh_token');
    const serializedBody = JSON.stringify(response.body);
    expect(response.body.data).not.toHaveProperty('tokens');
    expect(serializedBody).not.toContain(accessToken);
    expect(serializedBody).not.toContain(refreshToken);

    // La cookie emitida es una sesión utilizable.
    const profile = await request(server)
      .get('/api/v1/profile/me')
      .set('Cookie', `access_token=${accessToken}`);
    expect(profile.status).toBe(200);
    expect(profile.body.data.usuario).toMatchObject({ id: user.id, correo: user.correo });
  });

  it('rota el refresh por cookie y, al reutilizar el anterior, revoca toda la familia', async () => {
    const user = await registerUser({ verified: true });
    const loggedIn = await login(user);
    expect(loggedIn.status).toBe(200);
    const firstRefresh = cookieValue(loggedIn, 'refresh_token');

    // 1) El refresh por cookie rota: 200 y una cookie de refresh nueva.
    const rotated = await refreshWith(firstRefresh);
    expect(rotated.status).toBe(200);
    expect(rotated.body).toMatchObject({ success: true, message: 'Token renovado' });
    const secondRefresh = cookieValue(rotated, 'refresh_token');
    expect(secondRefresh).not.toBe(firstRefresh);

    const firstRow = await prisma.refreshToken.findUniqueOrThrow({
      where: { tokenHash: tokenService.hashToken(firstRefresh) },
    });
    const secondRow = await prisma.refreshToken.findUniqueOrThrow({
      where: { tokenHash: tokenService.hashToken(secondRefresh) },
    });
    expect(firstRow).toMatchObject({ generation: 0, revoked: true });
    expect(firstRow.rotatedAt).not.toBeNull();
    expect(secondRow).toMatchObject({
      generation: 1,
      revoked: false,
      rotatedAt: null,
      familyId: firstRow.familyId,
    });

    // 2) Política estricta vigente: reutilizar un refresh ya rotado se rechaza
    // y revoca toda su familia. Si el equipo adopta una ventana de gracia para
    // el refresh, esta prueba deberá ajustarse.
    const reused = await refreshWith(firstRefresh);
    expect(reused.status).toBe(401);
    expect(reused.body).toMatchObject({ success: false, error: { code: 'TOKEN_INVALID' } });

    // 3) La familia completa queda revocada: el refresh más reciente ya no sirve.
    const afterReuse = await refreshWith(secondRefresh);
    expect(afterReuse.status).toBe(401);
    expect(afterReuse.body).toMatchObject({ success: false, error: { code: 'TOKEN_INVALID' } });

    const family = await prisma.refreshToken.findMany({ where: { familyId: firstRow.familyId } });
    expect(family).toHaveLength(2);
    expect(family.every((row) => row.revoked)).toBe(true);
  });

  it('revoca el refresh al cerrar sesión: la cookie anterior ya no renueva', async () => {
    const user = await registerUser({ verified: true });
    const loggedIn = await login(user);
    expect(loggedIn.status).toBe(200);
    const refreshToken = cookieValue(loggedIn, 'refresh_token');
    const tokenHash = tokenService.hashToken(refreshToken);

    // Punto de partida: el refresh está vigente en la base.
    const before = await prisma.refreshToken.findUniqueOrThrow({ where: { tokenHash } });
    expect(before.revoked).toBe(false);

    const loggedOut = await request(server)
      .post('/api/v1/auth/logout')
      .set('Cookie', `refresh_token=${refreshToken}`)
      .send({});
    expect(loggedOut.status).toBe(204);

    const after = await prisma.refreshToken.findUniqueOrThrow({ where: { tokenHash } });
    expect(after.revoked).toBe(true);

    const renewed = await refreshWith(refreshToken);
    expect(renewed.status).toBe(401);
    expect(renewed.body).toMatchObject({ success: false, error: { code: 'TOKEN_INVALID' } });
  });
});
