import { randomUUID } from 'node:crypto';
import { EmailNotVerifiedError, InvalidCredentialsError } from '../../domain/errors/AuthErrors';
import { Email } from '../../domain/value-objects/Email';
import type { PublicUserProfile } from '../../domain/entities/User';
import type { UserRepository } from '../../domain/interfaces/UserRepository';
import type { PasswordHasher } from '../../domain/interfaces/PasswordHasher';
import type { TokenService, TokenPair } from '../../domain/interfaces/TokenService';
import type { UseCaseLogger } from '../../domain/interfaces/UseCaseLogger';
import { summarizeError } from '../../../../shared/errors/errorSummary';
import type { LoginInput } from '../dtos/authDtos';

export interface LoginResult {
  user: PublicUserProfile;
  tokens: TokenPair;
}

export class LoginUseCase {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly passwordHasher: PasswordHasher,
    private readonly tokenService: TokenService,
    private readonly log: UseCaseLogger,
  ) {}

  async execute(input: LoginInput): Promise<LoginResult> {
    const email = Email.create(input.correo);
    const user = await this.userRepository.findByEmail(email.value);

    if (!user || !user.isActive()) {
      throw new InvalidCredentialsError();
    }

    const passwordMatches = await this.passwordHasher.compare(input.password, user.passwordHash);
    if (!passwordMatches) {
      throw new InvalidCredentialsError();
    }

    // Bloqueo total (D5): sin correo verificado no se emite sesión.
    if (!user.isEmailVerified()) {
      throw new EmailNotVerifiedError();
    }

    // Rehash transparente: los hashes bcrypt existentes se migran a Argon2id
    // en el siguiente login válido. Es best-effort: un fallo aquí no debe
    // impedir que el usuario entre.
    if (this.passwordHasher.needsRehash(user.passwordHash)) {
      try {
        await this.userRepository.updatePassword(
          user.id,
          await this.passwordHasher.hash(input.password),
        );
      } catch (error) {
        // Se reintentará en el próximo login. Se deja constancia sin la
        // contraseña ni el hash: solo el usuario y el tipo de error.
        this.log.warn(
          { userId: user.id, error: summarizeError(error) },
          'No fue posible migrar el hash de la contraseña a Argon2id',
        );
      }
    }

    const tokens = this.tokenService.generateTokens({
      userId: user.id,
      role: user.roleName,
    });

    await this.userRepository.saveRefreshToken({
      userId: user.id,
      tokenHash: this.tokenService.hashToken(tokens.refreshToken),
      expiresAt: this.tokenService.refreshExpirationDate(),
      familyId: randomUUID(),
      generation: 0,
    });

    return {
      user: user.toPublicProfile(),
      tokens,
    };
  }
}
