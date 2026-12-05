import { ApiError } from '../../services/apiClient';
import type { RoleName } from '../types';
import { serverDetailsToFields, type FieldErrors } from './authSchemas';

/**
 * Traduce el error de `POST /auth/register` a lo que muestra el formulario
 * (hallazgo C2 del barrido).
 *
 * El catálogo de códigos sale de `ErrorCode` del API (`apps/api/src/shared/errors`)
 * y de lo que lanza el registro: los de duplicados (`EMAIL_`, `DOCUMENT_`,
 * `PHONE_` y `NIT_ALREADY_EXISTS`, `CONFLICT` por placa y `USER_ALREADY_EXISTS`),
 * los de rol (`ROLE_NOT_FOUND`, `ROLE_NOT_ALLOWED`), `VALIDATION_ERROR` y
 * `RATE_LIMITED`. El OpenAPI solo declara 409 para «correo o documento», pero el
 * API también responde 409 para celular, NIT y placa.
 *
 * El formulario tiene tres pasos: cada error debe devolver a la persona al paso
 * donde está el campo, no dejarla en el último viendo un mensaje sin contexto.
 */
export type RegisterStep = 1 | 2 | 3;

export interface RegisterErrorResolution {
  /** Paso al que debe volver el formulario; `undefined` conserva el actual. */
  step?: RegisterStep;
  fieldErrors: FieldErrors;
  generalError: string | null;
}

const UNEXPECTED_ERROR = 'Ocurrió un error inesperado. Intenta de nuevo.';
const RATE_LIMITED_ERROR = 'Demasiados intentos. Espera unos minutos e intenta de nuevo.';
const CHECK_FIELDS_ERROR = 'Revisa los campos marcados e intenta de nuevo.';
const ROLE_UNAVAILABLE_ERROR =
  'El perfil elegido no está disponible para registrarse. Usa «Cambiar de perfil» e inténtalo con otro.';

const PERSONAL_FIELDS: readonly string[] = ['nombre', 'documento', 'correo', 'celular'];
const CREDENTIAL_FIELDS: readonly string[] = [
  'password',
  'confirmarPassword',
  'aceptaTratamientoDatos',
];

/** Paso del formulario al que pertenece un campo; `null` si no pertenece a ninguno. */
export function stepForField(key: string): RegisterStep | null {
  if (PERSONAL_FIELDS.includes(key)) {
    return 1;
  }

  if (/^(finca|empresa|transportista)-/.test(key)) {
    return 2;
  }

  return CREDENTIAL_FIELDS.includes(key) ? 3 : null;
}

/** Las claves del servidor usan punto (`empresa.nit`); los campos del formulario, guion. */
function toFormFieldKeys(errors: FieldErrors): FieldErrors {
  return Object.fromEntries(
    Object.entries(errors).map(([key, message]) => [key.replace(/\./g, '-'), message])
  );
}

function earliestStep(fieldErrors: FieldErrors): RegisterStep | undefined {
  const steps = Object.keys(fieldErrors)
    .map(stepForField)
    .filter((step): step is RegisterStep => step !== null);

  return steps.length > 0 ? (Math.min(...steps) as RegisterStep) : undefined;
}

function onField(
  step: RegisterStep,
  field: string,
  message: string
): RegisterErrorResolution {
  return { step, fieldErrors: { [field]: message }, generalError: null };
}

function general(message: string): RegisterErrorResolution {
  return { fieldErrors: {}, generalError: message };
}

export function resolveRegisterError(
  error: unknown,
  context: { role: RoleName }
): RegisterErrorResolution {
  if (!(error instanceof ApiError)) {
    return general(UNEXPECTED_ERROR);
  }

  switch (error.code) {
    case 'EMAIL_ALREADY_EXISTS':
      return onField(1, 'correo', error.message);

    case 'DOCUMENT_ALREADY_EXISTS':
      return onField(1, 'documento', error.message);

    case 'PHONE_ALREADY_EXISTS':
      return onField(1, 'celular', error.message);

    case 'NIT_ALREADY_EXISTS':
      return onField(2, 'empresa-nit', error.message);

    // La única colisión que el registro reporta como CONFLICT es la placa.
    case 'CONFLICT':
      return context.role === 'transportista'
        ? onField(2, 'transportista-placa', error.message)
        : general(error.message);

    case 'ROLE_NOT_FOUND':
    case 'ROLE_NOT_ALLOWED':
      return general(ROLE_UNAVAILABLE_ERROR);

    case 'RATE_LIMITED':
      return general(RATE_LIMITED_ERROR);

    case 'VALIDATION_ERROR': {
      const fieldErrors = toFormFieldKeys(serverDetailsToFields(error.details));

      return Object.keys(fieldErrors).length > 0
        ? {
            step: earliestStep(fieldErrors),
            fieldErrors,
            generalError: CHECK_FIELDS_ERROR,
          }
        : general(error.message);
    }

    // `USER_ALREADY_EXISTS` (restricción única sin campo identificable), 5xx y
    // `NETWORK_ERROR`: el mensaje del servidor o del cliente ya es claro.
    default:
      return general(error.message);
  }
}
