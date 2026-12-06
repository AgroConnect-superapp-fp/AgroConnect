import { createContext } from 'react';
import type { LoginPayload, PublicUser, RegisterPayload } from '../types';
import type { AuthStatus } from './authReducer';

export type { AuthStatus } from './authReducer';

export interface AuthContextValue {
  status: AuthStatus;
  /** La sesión vino de una cookie restaurada al arrancar (no de login/demo). */
  restored: boolean;
  /** La sesión activa es la demo en memoria, no una cuenta real. */
  isDemo: boolean;
  usuario: PublicUser | null;
  login: (payload: LoginPayload) => Promise<void>;
  register: (payload: RegisterPayload) => Promise<void>;
  loginDemo: () => void;
  logout: () => Promise<void>;
  /**
   * Reintenta ya la confirmación de la sesión, sin esperar el retroceso. Solo
   * tiene efecto mientras el estado es `uncertain`.
   */
  retrySession: () => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);
