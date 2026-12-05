import { useState, type FormEvent } from 'react';
import { AuthShell } from '../components/AuthShell';
import { Button } from '../components/Button';
import { FormField } from '../components/FormField';
import { authApi } from '../api/authClient';
import {
  RESEND_SENT_MESSAGE,
  useResendVerification,
} from '../hooks/useResendVerification';
import {
  forgotPasswordSchema,
  zodErrorsToFields,
  type FieldErrors,
} from '../schemas/authSchemas';

interface VerifyEmailScreenProps {
  /**
   * Token del enlace del correo. `null` cuando se abre `/verificar` sin token
   * (enlace recortado, página guardada): no hay nada que confirmar, así que se
   * ofrece directamente pedir un enlace nuevo (hallazgo C2).
   */
  token: string | null;
  onSuccess: () => void;
  onRequestNewLink: () => void;
}

export function VerifyEmailScreen({
  token,
  onSuccess,
  onRequestNewLink,
}: VerifyEmailScreenProps): React.ReactElement {
  const [status, setStatus] = useState<'idle' | 'verifying' | 'success' | 'error'>(
    'idle'
  );
  const [correo, setCorreo] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const resend = useResendVerification();

  const hasToken = token !== null;
  const showResend = !hasToken || status === 'error';

  async function handleVerify(): Promise<void> {
    if (token === null || status === 'verifying') {
      return;
    }

    setStatus('verifying');

    try {
      await authApi.verifyEmail(token);
      setStatus('success');
    } catch {
      setStatus('error');
    }
  }

  async function handleResend(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();

    if (resend.status === 'sending') {
      return;
    }

    const parsed = forgotPasswordSchema.safeParse({ correo });
    if (!parsed.success) {
      setFieldErrors(zodErrorsToFields(parsed.error));
      return;
    }

    setFieldErrors({});
    await resend.resend(parsed.data.correo);
  }

  return (
    <AuthShell
      title="Verifica tu correo"
      subtitle={
        hasToken
          ? 'Confirma tu cuenta para activar todas las funciones de AgroConnect.'
          : 'No encontramos un enlace de verificación en esta dirección. Escribe tu correo y te enviaremos uno nuevo.'
      }
      footer={
        <button
          type="button"
          onClick={onRequestNewLink}
          className="min-h-12 text-gray-500 underline-offset-4 hover:underline"
        >
          Volver al inicio de sesión
        </button>
      }
    >
      {status === 'success' ? (
        <div className="flex flex-col gap-4">
          <div
            role="status"
            data-testid="verify-success"
            className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800"
          >
            Tu correo fue verificado correctamente. Ya puedes disfrutar de todas las
            funciones.
          </div>
          <Button type="button" fullWidth onClick={onSuccess}>
            Ir a iniciar sesión
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {status === 'error' && (
            <div
              role="alert"
              data-testid="verify-error"
              className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
            >
              El enlace de verificación es inválido o expiró. Puedes solicitar uno nuevo.
            </div>
          )}

          {hasToken && status !== 'error' && (
            <Button
              type="button"
              loading={status === 'verifying'}
              fullWidth
              onClick={() => void handleVerify()}
            >
              {status === 'verifying' ? 'Verificando…' : 'Confirmar verificación'}
            </Button>
          )}

          {showResend && (
            <form
              onSubmit={(event) => void handleResend(event)}
              noValidate
              className="flex flex-col gap-3"
            >
              {resend.status === 'sent' ? (
                <div
                  role="status"
                  data-testid="verify-resent"
                  className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800"
                >
                  {RESEND_SENT_MESSAGE}
                </div>
              ) : (
                <>
                  <FormField
                    id="verify-correo"
                    label="Correo electrónico"
                    type="email"
                    value={correo}
                    onChange={setCorreo}
                    error={fieldErrors.correo ?? resend.error ?? undefined}
                    placeholder="tucorreo@ejemplo.com"
                    autoComplete="email"
                  />
                  <Button
                    type="submit"
                    variant="secondary"
                    loading={resend.status === 'sending'}
                    fullWidth
                  >
                    {resend.status === 'sending'
                      ? 'Enviando…'
                      : 'Reenviar enlace de verificación'}
                  </Button>
                </>
              )}
            </form>
          )}
        </div>
      )}
    </AuthShell>
  );
}
