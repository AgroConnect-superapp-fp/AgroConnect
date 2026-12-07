import type { Pool } from 'pg';
import { PrismaService } from '../../../src/prisma/prisma.service';

describe('PrismaService', () => {
  it('conecta al iniciar el módulo y desconecta el pool al apagar la aplicación', async () => {
    const service = new PrismaService();
    const connect = jest.spyOn(service, '$connect').mockResolvedValue(undefined);
    const disconnect = jest.spyOn(service, '$disconnect').mockResolvedValue(undefined);

    await service.onModuleInit();
    expect(connect).toHaveBeenCalledTimes(1);

    await service.onApplicationShutdown();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('expone el cliente generado por Prisma', () => {
    const service = new PrismaService();

    expect(service).toBeDefined();
    expect(typeof service.$connect).toBe('function');
    expect(typeof service.user).toBe('object');
  });

  it('construye el pool con esperas acotadas y un manejador de errores (B10)', () => {
    const service = new PrismaService();
    const pool = (service as unknown as { pool: Pool }).pool;

    expect(pool.options).toMatchObject({
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 10_000,
    });
    expect(pool.listenerCount('error')).toBe(1);
    // A6: el search_path se fija en cada conexión nueva, antes de entregarla.
    expect(pool.options).toHaveProperty('onConnect', expect.any(Function));
  });

  it('cierra el pool aunque $disconnect falle y tolera un pool ya cerrado', async () => {
    const service = new PrismaService();
    const pool = (service as unknown as { pool: Pool }).pool;
    const end = jest.spyOn(pool, 'end');
    jest.spyOn(service, '$disconnect').mockRejectedValue(new Error('adapter ya cerrado'));

    await expect(service.onApplicationShutdown()).rejects.toThrow('adapter ya cerrado');
    expect(end).toHaveBeenCalledTimes(1);

    // Un segundo cierre (el adapter ya terminó el pool) no impide el apagado.
    jest.spyOn(service, '$disconnect').mockResolvedValue(undefined);
    await expect(service.onApplicationShutdown()).resolves.toBeUndefined();
    expect(end).toHaveBeenCalledTimes(2);
  });
});
