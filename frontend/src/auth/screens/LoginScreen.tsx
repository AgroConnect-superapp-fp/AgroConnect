import { useState, type FormEvent } from 'react';
import { AuthShell } from '../components/AuthShell';
import { Button } from '../components/Button';
import { FormField } from '../components/FormField';
import { useAuth } from '../context/useAuth';
import {
  RESEND_SENT_MESSAGE,
  useResendVerification,
} from '../hooks/useResendVerification';
import {
  forgotPasswordSchema,
  loginSchema,
  zodErrorsToFields,
  type FieldErrors,
} from '../schemas/authSchemas';
import { ApiError } from '../api/authClient';

interface LoginScreenProps {
  onBack: () => void;
  onGoToRegister: () => void;
  onGoToForgotPassword: () => void;
  onSuccess: () => void;
}

export function LoginScreen({
  onBack,
  onGoToRegister,
  onGoToForgotPassword,
  onSuccess,
}: LoginScreenProps): React.ReactElement {
  const { login } = useAuth();
  const [correo, setCorreo] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // El API responde EMAIL_NOT_VERIFIED solo con la contraseña correcta: se
  // ofrece reenviar el enlace a quien perdió el correo de verificación (C2).
  const [needsVerification, setNeedsVerification] = useState(false);
  const resend = useResendVerification();

  async function handleResendVerification(): Promise<void> {
    const parsed = forgotPasswordSchema.safeParse({ correo });
    if (!parsed.success) {
      setFieldErrors(zodErrorsToFields(parsed.error));
      return;
    }

    setFieldErrors({});
    await resend.resend(parsed.data.correo);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();

    if (submitting) {
      return;
    }

    setGeneralError(null);
    setNeedsVerification(false);
    resend.reset();

    const parsed = loginSchema.safeParse({ correo, password });
    if (!parsed.success) {
      setFieldErrors(zodErrorsToFields(parsed.error));
      return;
    }

    setFieldErrors({});
    setSubmitting(true);

    let authenticated = false;

    try {
      await login(parsed.data);
      authenticated = true;
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.code === 'INVALID_CREDENTIALS') {
          setGeneralError('Correo o contraseña incorrectos');
        } else if (error.code === 'EMAIL_NOT_VERIFIED') {
          setGeneralError(
            'Aún no has verificado tu correo. Abre el enlace que te enviamos o pide uno nuevo.'
          );
          setNeedsVerification(true);
        } else if (error.code === 'RATE_LIMITED') {
          setGeneralError('Demasiados intentos. Espera unos minutos e intenta de nuevo.');
        } else if (error.status === 422 && error.details) {
          setFieldErrors(
            Object.fromEntries(
              error.details.map((detail) => {
                const [key, ...rest] = detail.split(': ');
                return [key, rest.join(': ')];
              })
            )
          );
        } else {
          setGeneralError(error.message);
        }
      } else {
        setGeneralError('Ocurrió un error inesperado. Intenta de nuevo.');
      }
    } finally {
      setSubmitting(false);
    }

    // Navegar fuera del `try`: un fallo de navegación no debe reportarse como
    // credenciales inválidas.
    if (authenticated) {
      onSuccess();
    }
  }

  return (
    <AuthShell
      title="Inicia sesión"
      subtitle="Accede a tu panel para gestionar tus cosechas, pedidos y entregas."
      footer={
        <div className="flex flex-col items-center gap-2">
          <span>
            ¿Aún no tienes cuenta?{' '}
            <button
              type="button"
              onClick={onGoToRegister}
              className="min-h-12 font-semibold text-agro-green underline-offset-4 hover:underline"
            >
              Crear cuenta
            </button>
          </span>
          <button
            type="button"
            onClick={onGoToForgotPassword}
            className="min-h-12 font-medium text-agro-green underline-offset-4 hover:underline"
          >
            ¿Olvidaste tu contraseña?
          </button>
          <button
            type="button"
            onClick={onBack}
            className="min-h-12 text-gray-500 underline-offset-4 hover:underline"
          >
            Volver al inicio
          </button>
        </div>
      }
    >
      <form
        onSubmit={(event) => void handleSubmit(event)}
        noValidate
        className="flex flex-col gap-4"
      >
        {generalError && (
          <div
            role="alert"
            data-testid="login-error"
            className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
          >
            {generalError}
          </div>
        )}

        {needsVerification &&
          (resend.status === 'sent' ? (
            <div
              role="status"
              data-testid="login-resent"
              className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800"
            >
              {RESEND_SENT_MESSAGE}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <Button
                type="button"
                variant="secondary"
                fullWidth
                loading={resend.status === 'sending'}
                data-testid="login-resend"
                onClick={() => void handleResendVerification()}
              >
                {resend.status === 'sending'
                  ? 'Enviando…'
                  : 'Reenviar enlace de verificación'}
              </Button>
              {resend.error && (
                <p
                  role="alert"
                  data-testid="login-resend-error"
                  className="text-sm font-medium text-red-600"
                >
                  {resend.error}
                </p>
              )}
            </div>
          ))}

        <FormField
          id="login-correo"
          label="Correo electrónico"
          type="email"
          value={correo}
          onChange={setCorreo}
          error={fieldErrors.correo}
          placeholder="tucorreo@ejemplo.com"
          autoComplete="email"
        />

        <FormField
          id="login-password"
          label="Contraseña"
          type="password"
          value={password}
          onChange={setPassword}
          error={fieldErrors.password}
          placeholder="Tu contraseña"
          autoComplete="current-password"
        />

        <Button type="submit" loading={submitting} fullWidth>
          {submitting ? 'Ingresando…' : 'Iniciar sesión'}
        </Button>
      </form>
    </AuthShell>
  );
}
