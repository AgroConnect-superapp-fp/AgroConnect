import type { UserRepository } from '../../domain/interfaces/UserRepository';
import type { TokenService } from '../../domain/interfaces/TokenService';
import type { UseCaseLogger } from '../../domain/interfaces/UseCaseLogger';
import { summarizeError } from '../../../../shared/errors/errorSummary';
import type { LogoutInput } from '../dtos/authDtos';

export class LogoutUseCase {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly tokenService: TokenService,
    private readonly log: UseCaseLogger,
  ) {}

  async execute(input: LogoutInput): Promise<void> {
    try {
      this.tokenService.verifyRefreshToken(input.refreshToken);
    } catch (error) {
      // Cerrar sesión es idempotente: un refresh token inválido o vencido no
      // deja nada por revocar y no es un error del cliente. Se registra a
      // nivel debug, sin el token.
      this.log.debug(
        { error: summarizeError(error) },
        'Logout con un refresh token no válido: no hay nada que revocar',
      );
      return;
    }

    const tokenHash = this.tokenService.hashToken(input.refreshToken);
    await this.userRepository.revokeRefreshToken(tokenHash);
  }
}
