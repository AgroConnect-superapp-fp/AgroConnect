import { Controller, Get, HttpCode, HttpStatus, Res } from '@nestjs/common';
import type { Response } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { logger } from '../shared/logger/logger';

/**
 * Sondas de salud.
 *
 * - `GET /health` (liveness): solo confirma que el proceso responde. Es el
 *   `healthCheckPath` de Render y NO toca la base de datos: un fallo de la DB
 *   no debe provocar reinicios en bucle del servicio.
 * - `GET /health/ready` (readiness): comprueba tres cosas contra PostgreSQL:
 *   que responde (`SELECT 1`), que una tabla propia se resuelve SIN calificar
 *   (`to_regclass('plots')`, la forma en que la leen las consultas SQL crudas
 *   de los repositorios: falla con un `DATABASE_SCHEMA` inexistente o con el
 *   `search_path` sin aplicar) y que PostGIS responde (`PostGIS_Version()`).
 *   Devuelve 200 si todo pasa y 503 si algo falla.
 *
 * El 503 lleva siempre el mismo cuerpo genérico (`database: "down"`): la
 * sonda es pública y no debe revelar qué parte falló. El motivo real queda
 * solo en el log del servidor.
 *
 * El contrato de `/health` se mantiene idéntico al del backend legacy.
 */
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  check(): { status: string; service: string } {
    return {
      status: 'ok',
      service: 'agroconnect-api',
    };
  }

  @Get('ready')
  async ready(
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ status: string; service: string; database: string }> {
    try {
      await this.checkDatabase();
      return {
        status: 'ok',
        service: 'agroconnect-api',
        database: 'up',
      };
    } catch (error) {
      logger.error({ err: error }, 'Readiness: la base de datos no está lista');
      response.status(HttpStatus.SERVICE_UNAVAILABLE);
      return {
        status: 'error',
        service: 'agroconnect-api',
        database: 'down',
      };
    }
  }

  private async checkDatabase(): Promise<void> {
    await this.prisma.$queryRaw`SELECT 1`;

    const tables = await this.prisma.$queryRaw<Array<{ ok: unknown }>>`
      SELECT to_regclass('plots') IS NOT NULL AS ok
    `;
    if (!tables[0]?.ok) {
      throw new Error(
        'La tabla "plots" no se resuelve sin calificar: revisa DATABASE_SCHEMA y el search_path de la conexión',
      );
    }

    await this.prisma.$queryRaw`SELECT PostGIS_Version()`;
  }
}
