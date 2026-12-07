import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '../../src/generated/prisma/client';
import { PrismaUserRepository } from '../../src/modules/identity/infrastructure/repositories/PrismaUserRepository';
import { PrismaService } from '../../src/prisma/prisma.service';
import { closePrismaService } from '../helpers/closePrismaService';
import { registerPayload } from '../helpers/identityE2E';

/**
 * Continuidad de la administración bajo cambios simultáneos, contra PostgreSQL real.
 *
 * La garantía de diseño tiene dos piezas que viven en `PrismaUserRepository`: un
 * bloqueo asesor (`pg_advisory_xact_lock`) que serializa los cambios que afectan
 * a los administradores y la regla del último administrador activo, que
 * rechaza el cambio si dejaría la plataforma sin ninguno.
 *
 * Aislamiento de datos: la regla cuenta TODOS los administradores activos de la
 * base, y la base de pruebas es compartida (puede haber administradores ajenos
 * a esta prueba que no se deben tocar). Por eso cada caso crea sus propios
 * administradores y el conteo del repositorio se acota a ellos mediante una
 * extensión de consulta del cliente Prisma. Todo lo demás (bloqueo, lectura del
 * destino, actualización y revocación) usa el repositorio y la base reales.
 *
 * Ventana de la carrera: tras contar, la extensión retiene unos milisegundos la
 * respuesta. Con el bloqueo asesor activo eso no cambia el resultado; sin él,
 * ambas transacciones leerían el mismo conteo y las dos prosperarían, dejando
 * cero administradores. Así la prueba falla de forma determinista si se quita
 * la protección, en lugar de depender de la suerte del reparto de tiempos.
 *
 * Nota: la prueba actúa sobre el repositorio (donde viven el bloqueo y la regla)
 * y no sobre HTTP: la segunda petición podría ser rechazada con 401 por el guard
 * antes de llegar al repositorio, según quién confirme primero.
 */
describe('Continuidad de la administración con cambios simultáneos (e2e)', () => {
  /** Retención del conteo: ensancha la ventana de la carrera, no condiciona el resultado. */
  const HOLD_MS = 150;

  let prisma: PrismaService;
  let repository: PrismaUserRepository;
  let adminRoleId: string;
  let buyerRoleId: string;

  /** Administradores de la prueba en curso: el conteo del repositorio se limita a ellos. */
  const scope: { adminIds: string[]; holdMs: number; countCalls: number } = {
    adminIds: [],
    holdMs: 0,
    countCalls: 0,
  };
  const createdIds: string[] = [];

  const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.onModuleInit();

    const scopedPrisma = prisma.$extends({
      query: {
        user: {
          async count({ args, query }) {
            scope.countCalls += 1;
            const total = await query({
              ...args,
              where: { AND: [args.where ?? {}, { id: { in: scope.adminIds } }] },
            });
            await delay(scope.holdMs);
            return total;
          },
        },
      },
    });
    repository = new PrismaUserRepository(scopedPrisma as unknown as PrismaClient);

    const [adminRole, buyerRole] = await Promise.all([
      prisma.role.findUniqueOrThrow({ where: { name: 'administrador' } }),
      prisma.role.findUniqueOrThrow({ where: { name: 'comprador_b2c' } }),
    ]);
    adminRoleId = adminRole.id;
    buyerRoleId = buyerRole.id;
  });

  afterEach(async () => {
    scope.adminIds = [];
    scope.holdMs = 0;
    scope.countCalls = 0;
    await prisma.user.deleteMany({ where: { id: { in: createdIds.splice(0) } } });
  });

  afterAll(async () => {
    await closePrismaService(prisma);
  });

  /** Crea un administrador activo propio de la prueba y devuelve su id. */
  const createAdmin = async (etiqueta: string): Promise<string> => {
    const id = randomUUID();
    // Documento, correo y celular únicos: los mismos generadores de las e2e de identidad.
    const identidad = registerPayload();

    await prisma.user.create({
      data: {
        id,
        fullName: `Administrador ${etiqueta}`,
        document: identidad.documento as string,
        email: identidad.correo as string,
        phone: identidad.celular as string,
        passwordHash: 'hash',
        roleId: adminRoleId,
        status: 'ACTIVO',
        acceptsDataProcessing: true,
        emailVerifiedAt: new Date(),
      },
    });
    createdIds.push(id);

    return id;
  };

  /** Fija el alcance de la regla a los administradores indicados y activa la retención. */
  const limitScopeTo = (adminIds: string[]): void => {
    scope.adminIds = adminIds;
    scope.holdMs = HOLD_MS;
    scope.countCalls = 0;
  };

  /**
   * La retención y el alcance solo actúan si el repositorio cuenta con `user.count`.
   * Si cambia a otra consulta, la prueba debe fallar y no pasar sin probar nada.
   */
  const expectScopedCounts = (): void => {
    expect(scope.countCalls).toBeGreaterThanOrEqual(2);
  };

  const stateOf = async (id: string): Promise<{ status: string; role: string }> => {
    const user = await prisma.user.findUniqueOrThrow({
      where: { id },
      include: { role: true },
    });
    return { status: user.status, role: user.role.name };
  };

  it('solo prospera una de dos desactivaciones simultáneas entre administradores y queda uno activo', async () => {
    const adminA = await createAdmin('A');
    const adminB = await createAdmin('B');
    limitScopeTo([adminA, adminB]);

    // A desactiva a B y, a la vez, B desactiva a A.
    const [resultOnB, resultOnA] = await Promise.all([
      repository.updateStatusPreservingAdminContinuity(adminB, 'INACTIVO'),
      repository.updateStatusPreservingAdminContinuity(adminA, 'INACTIVO'),
    ]);
    expectScopedCounts();

    // Nunca dos éxitos: uno prospera y el otro se rechaza por ser el último activo.
    expect([resultOnB.outcome, resultOnA.outcome].sort()).toEqual(['LAST_ACTIVE_ADMIN', 'UPDATED']);

    // El estado en la base es coherente con los resultados y queda exactamente un activo.
    const stateB = await stateOf(adminB);
    const stateA = await stateOf(adminA);
    expect(stateB.status).toBe(resultOnB.outcome === 'UPDATED' ? 'INACTIVO' : 'ACTIVO');
    expect(stateA.status).toBe(resultOnA.outcome === 'UPDATED' ? 'INACTIVO' : 'ACTIVO');
    expect([stateA, stateB].filter((state) => state.status === 'ACTIVO')).toHaveLength(1);
  });

  it('solo prospera una de dos degradaciones simultáneas entre administradores y queda uno activo', async () => {
    const adminA = await createAdmin('A');
    const adminB = await createAdmin('B');
    limitScopeTo([adminA, adminB]);

    // A degrada a B y, a la vez, B degrada a A.
    const [resultOnB, resultOnA] = await Promise.all([
      repository.updateRolePreservingAdminContinuity(adminB, buyerRoleId, 'comprador_b2c'),
      repository.updateRolePreservingAdminContinuity(adminA, buyerRoleId, 'comprador_b2c'),
    ]);
    expectScopedCounts();

    expect([resultOnB.outcome, resultOnA.outcome].sort()).toEqual(['LAST_ACTIVE_ADMIN', 'UPDATED']);

    const stateB = await stateOf(adminB);
    const stateA = await stateOf(adminA);
    expect(stateB.role).toBe(resultOnB.outcome === 'UPDATED' ? 'comprador_b2c' : 'administrador');
    expect(stateA.role).toBe(resultOnA.outcome === 'UPDATED' ? 'comprador_b2c' : 'administrador');
    expect(
      [stateA, stateB].filter(
        (state) => state.role === 'administrador' && state.status === 'ACTIVO',
      ),
    ).toHaveLength(1);
  });

  it('permite dos desactivaciones simultáneas cuando queda otro administrador activo', async () => {
    const adminA = await createAdmin('A');
    const adminB = await createAdmin('B');
    const adminC = await createAdmin('C');
    limitScopeTo([adminA, adminB, adminC]);

    const results = await Promise.all([
      repository.updateStatusPreservingAdminContinuity(adminA, 'INACTIVO'),
      repository.updateStatusPreservingAdminContinuity(adminB, 'SUSPENDIDO'),
    ]);

    // La regla no bloquea de más: con un tercero activo, ambos cambios son válidos.
    expectScopedCounts();
    expect(results.map((result) => result.outcome)).toEqual(['UPDATED', 'UPDATED']);
    expect((await stateOf(adminA)).status).toBe('INACTIVO');
    expect((await stateOf(adminB)).status).toBe('SUSPENDIDO');
    expect((await stateOf(adminC)).status).toBe('ACTIVO');
  });
});
