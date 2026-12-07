import type { PrismaService } from '../../src/prisma/prisma.service';

/** Nombres con los que `PrismaService` ha expuesto el cierre de su pool de `pg`. */
type ShutdownHookName = 'onApplicationShutdown' | 'onModuleDestroy';

type WithShutdownHook<Name extends ShutdownHookName> = Record<Name, () => Promise<void>>;

function hasShutdownHook<Name extends ShutdownHookName>(
  service: object,
  name: Name,
): service is WithShutdownHook<Name> {
  return name in service && typeof Reflect.get(service, name) === 'function';
}

/**
 * Cierra el pool de `pg` de un `PrismaService` creado a mano en una prueba.
 *
 * `await prisma.$disconnect()` NO basta: `PrismaService` crea el pool y se lo da
 * al adapter como pool externo, y `@prisma/adapter-pg` no cierra un pool que no
 * creó (solo suelta su escucha de errores). Sin `pool.end()` queda una conexión
 * inactiva que retiene el proceso de Jest hasta el `idleTimeoutMillis` de `pg`
 * (10 s por defecto).
 *
 * El método que cierra el pool cambió de nombre: `onModuleDestroy` y, desde que
 * Nest lo ejecuta antes de cerrar el servidor HTTP, `onApplicationShutdown`.
 * Esta función admite los dos para que las pruebas no dependan de cuál de las
 * dos versiones de `PrismaService` esté en la rama.
 */
export async function closePrismaService(prisma: PrismaService): Promise<void> {
  // La clase declara solo uno de los dos métodos según la rama; con `object` la
  // comprobación `in` compila en ambas.
  const service: object = prisma;

  if (hasShutdownHook(service, 'onApplicationShutdown')) {
    await service.onApplicationShutdown();
    return;
  }
  if (hasShutdownHook(service, 'onModuleDestroy')) {
    await service.onModuleDestroy();
    return;
  }
  throw new Error('PrismaService no expone onApplicationShutdown ni onModuleDestroy');
}
