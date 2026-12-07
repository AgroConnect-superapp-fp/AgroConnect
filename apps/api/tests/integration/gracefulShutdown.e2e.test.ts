import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Controller, Get, Module } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';

/**
 * Cierre ordenado (B10).
 *
 * Nest ejecuta `onModuleDestroy` ANTES de cerrar el servidor HTTP y
 * `onApplicationShutdown` DESPUÉS de que las peticiones en curso terminan. Si
 * el pool se cerrara en el primero, una petición que ya estaba dentro (como la
 * de esta prueba, que consulta la base 400 ms después de llegar) fallaría con
 * «Cannot use a pool after calling end on the pool» y respondería 500.
 *
 * `app.close()` ejecuta la misma secuencia que la señal SIGTERM cuando está
 * activado `enableShutdownHooks()`.
 */
@Controller('lento')
class LentoController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async lento(): Promise<unknown> {
    await new Promise((resolve) => setTimeout(resolve, 400));
    return this.prisma.$queryRaw`SELECT 1 AS ok`;
  }
}

@Module({ imports: [PrismaModule], controllers: [LentoController] })
class LentoModule {}

describe('cierre ordenado de la API (B10)', () => {
  it('una petición en vuelo termina bien aunque la aplicación empiece a cerrarse', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [LentoModule] }).compile();
    const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as { port: number };
    const prisma = app.get(PrismaService);

    const enVuelo = fetch(`http://127.0.0.1:${port}/lento`, {
      headers: { connection: 'close' },
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const cierre = app.close();

    const respuesta = await enVuelo;
    expect(respuesta.status).toBe(200);
    expect(await respuesta.json()).toEqual([{ ok: 1 }]);

    await cierre;
    // Al terminar el cierre el pool sí quedó cerrado.
    await expect(prisma.$queryRaw`SELECT 1`).rejects.toThrow(/pool/i);
  });

  it('main.ts activa los shutdown hooks (no se puede importar sin arrancar la API)', () => {
    const main = readFileSync(path.resolve(__dirname, '../../src/main.ts'), 'utf8');

    expect(main).toMatch(/^\s*app\.enableShutdownHooks\(\);/m);
  });
});
