import type { PrismaService } from '../../../src/prisma/prisma.service';
import { closePrismaService } from '../../helpers/closePrismaService';

/** Un PrismaService de mentira que solo tiene los ganchos que se le indiquen. */
function serviceWith(hooks: object): PrismaService {
  return hooks as unknown as PrismaService;
}

describe('closePrismaService', () => {
  it('usa onApplicationShutdown cuando la clase lo define (PrismaService con el cierre de #145)', async () => {
    const onApplicationShutdown = jest.fn().mockResolvedValue(undefined);

    await closePrismaService(serviceWith({ onApplicationShutdown }));

    expect(onApplicationShutdown).toHaveBeenCalledTimes(1);
  });

  it('usa onModuleDestroy cuando es el único que existe (PrismaService anterior)', async () => {
    const onModuleDestroy = jest.fn().mockResolvedValue(undefined);

    await closePrismaService(serviceWith({ onModuleDestroy }));

    expect(onModuleDestroy).toHaveBeenCalledTimes(1);
  });

  it('con los dos presentes cierra una sola vez, por onApplicationShutdown', async () => {
    const onApplicationShutdown = jest.fn().mockResolvedValue(undefined);
    const onModuleDestroy = jest.fn().mockResolvedValue(undefined);

    await closePrismaService(serviceWith({ onApplicationShutdown, onModuleDestroy }));

    expect(onApplicationShutdown).toHaveBeenCalledTimes(1);
    expect(onModuleDestroy).not.toHaveBeenCalled();
  });

  it('llama al gancho como método del servicio: this sigue siendo el PrismaService', async () => {
    const receivers: unknown[] = [];
    const service = serviceWith({
      async onApplicationShutdown(this: unknown): Promise<void> {
        receivers.push(this);
      },
    });

    await closePrismaService(service);

    expect(receivers).toEqual([service]);
  });

  it('falla en voz alta si no hay ningún gancho: un pool sin cerrar retiene a Jest', async () => {
    await expect(closePrismaService(serviceWith({}))).rejects.toThrow(
      'PrismaService no expone onApplicationShutdown ni onModuleDestroy',
    );
  });

  it('ignora una propiedad con ese nombre que no sea una función', async () => {
    const onModuleDestroy = jest.fn().mockResolvedValue(undefined);

    await closePrismaService(
      serviceWith({ onApplicationShutdown: 'no-soy-una-funcion', onModuleDestroy }),
    );

    expect(onModuleDestroy).toHaveBeenCalledTimes(1);
  });
});
