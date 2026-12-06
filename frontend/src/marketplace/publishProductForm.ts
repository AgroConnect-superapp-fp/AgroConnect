import {
  COLOMBIA_GEO_BOUNDS,
  publishProductSchema,
  type PublishProductInput,
} from '@agroconnect/contracts';
import { z } from 'zod';
import { serverDetailsToFields } from '../auth/schemas/authSchemas';
import { ApiError } from '../services/apiClient';
import { parseDecimal } from '../utils/parseDecimal';

/**
 * Lógica pura del formulario «Publicar una cosecha».
 *
 * La validación usa `publishProductSchema` del contrato (única fuente de
 * verdad, ADR-015). El contrato admite cualquier coordenada del planeta
 * (±90, ±180); AgroConnect solo opera en Colombia, así que este módulo lo
 * restringe con `COLOMBIA_GEO_BOUNDS`, la misma constante que usa el contrato
 * de parcelas. El payload resultante sigue cumpliendo el contrato del API.
 */

const { minLat, maxLat, minLng, maxLng } = COLOMBIA_GEO_BOUNDS;

/** Los límites se muestran con coma decimal, como se escriben en Colombia. */
function formatBound(value: number): string {
  return String(value).replace('.', ',');
}

export const LATITUDE_HELP = `Entre ${formatBound(minLat)} y ${formatBound(maxLat)} (Colombia). Puedes usar coma o punto.`;
export const LONGITUDE_HELP = `Entre ${formatBound(minLng)} y ${formatBound(maxLng)} (Colombia). Lleva signo negativo.`;

const LATITUDE_RANGE_MESSAGE = `La latitud debe estar entre ${formatBound(minLat)} y ${formatBound(maxLat)} (Colombia).`;
const LONGITUDE_RANGE_MESSAGE = `La longitud debe estar entre ${formatBound(minLng)} y ${formatBound(maxLng)} (Colombia). Recuerda el signo negativo, por ejemplo -75,68.`;

export const INVALID_NUMBER_MESSAGE = 'Escribe un número válido, por ejemplo 12,5.';
const INVALID_OPTION_MESSAGE = 'Selecciona una opción válida.';

/** El esquema del contrato con latitud y longitud acotadas a Colombia. */
export const publishFormSchema = publishProductSchema.extend({
  lat: z
    .number({ error: 'La latitud es obligatoria' })
    .min(minLat, LATITUDE_RANGE_MESSAGE)
    .max(maxLat, LATITUDE_RANGE_MESSAGE),
  lng: z
    .number({ error: 'La longitud es obligatoria' })
    .min(minLng, LONGITUDE_RANGE_MESSAGE)
    .max(maxLng, LONGITUDE_RANGE_MESSAGE),
});

/** Campos visibles del formulario, en el orden en que aparecen en pantalla. */
export const PUBLISH_FIELD_KEYS = [
  'name',
  'department',
  'municipality',
  'crop',
  'certification',
  'area',
  'productivity',
  'lat',
  'lng',
  'contact',
  'description',
  'images',
] as const;

export type PublishFieldKey = (typeof PUBLISH_FIELD_KEYS)[number];

/** `form` agrupa los errores que no pertenecen a ningún campo visible. */
export type PublishFieldErrors = Partial<Record<PublishFieldKey | 'form', string>>;

const NUMERIC_FIELD_KEYS = ['area', 'productivity', 'lat', 'lng'] as const;

/** Id del control en el DOM; también la base de `${id}-error` para `aria-describedby`. */
export function publishFieldId(key: PublishFieldKey): string {
  return `publish-${key}`;
}

/** Primer campo con error, en el orden visual del formulario. */
export function firstInvalidField(errors: PublishFieldErrors): PublishFieldKey | null {
  return PUBLISH_FIELD_KEYS.find((key) => errors[key] !== undefined) ?? null;
}

export interface PublishFormValues {
  name: string;
  department: string;
  municipality: string;
  crop: string;
  certification: string;
  area: string;
  productivity: string;
  lat: string;
  lng: string;
  contact: string;
  description: string;
  images: PublishProductInput['images'];
}

export type PublishValidationResult =
  { ok: true; data: PublishProductInput } | { ok: false; errors: PublishFieldErrors };

function isFieldKey(value: unknown): value is PublishFieldKey {
  return PUBLISH_FIELD_KEYS.includes(value as PublishFieldKey);
}

/** Traduce los issues de Zod a un mensaje por campo (gana el primero de cada uno). */
export function mapIssuesToFieldErrors(error: z.ZodError): PublishFieldErrors {
  const errors: PublishFieldErrors = {};

  for (const issue of error.issues) {
    const head = issue.path[0];
    const key = isFieldKey(head) ? head : 'form';

    if (errors[key] !== undefined) {
      continue;
    }

    const isOptionField = key === 'crop' || key === 'certification';
    errors[key] =
      isOptionField && issue.code === 'invalid_value'
        ? INVALID_OPTION_MESSAGE
        : issue.message;
  }

  return errors;
}

export function validatePublishForm(values: PublishFormValues): PublishValidationResult {
  const localErrors: PublishFieldErrors = {};
  const numbers: Partial<Record<(typeof NUMERIC_FIELD_KEYS)[number], number>> = {};

  for (const key of NUMERIC_FIELD_KEYS) {
    const raw = values[key];
    const parsed = parseDecimal(raw);

    if (parsed !== null) {
      numbers[key] = parsed;
    } else if (raw.trim() !== '') {
      // El texto existe pero no es un número: el mensaje del contrato
      // («obligatorio») sería engañoso, así que se prefiere uno propio.
      localErrors[key] = INVALID_NUMBER_MESSAGE;
    }
  }

  const result = publishFormSchema.safeParse({
    name: values.name,
    department: values.department,
    municipality: values.municipality,
    crop: values.crop,
    certification: values.certification || undefined,
    contact: values.contact.trim() || undefined,
    description: values.description.trim() || undefined,
    images: values.images,
    coordinates: [],
    ...numbers,
  });

  if (result.success) {
    return { ok: true, data: result.data };
  }

  return {
    ok: false,
    errors: { ...mapIssuesToFieldErrors(result.error), ...localErrors },
  };
}

/** La coordenada cae dentro del rectángulo de Colombia (no es una distancia ni un área). */
export function isWithinColombia(lat: number, lng: number): boolean {
  return lat >= minLat && lat <= maxLat && lng >= minLng && lng <= maxLng;
}

export interface PublishFailure {
  message: string;
  fieldErrors: PublishFieldErrors;
}

const GENERIC_PUBLISH_ERROR = 'No fue posible publicar el producto. Intenta de nuevo.';

/** Convierte el error del API en un mensaje general y, si procede, errores por campo. */
export function describePublishFailure(error: unknown): PublishFailure {
  if (!(error instanceof ApiError)) {
    return { message: GENERIC_PUBLISH_ERROR, fieldErrors: {} };
  }

  if (error.code === 'VALIDATION_ERROR' && error.details) {
    const fieldErrors: PublishFieldErrors = {};

    for (const [path, message] of Object.entries(serverDetailsToFields(error.details))) {
      const head = path.split('.')[0];

      if (isFieldKey(head) && message !== undefined && fieldErrors[head] === undefined) {
        fieldErrors[head] = message;
      }
    }

    if (Object.keys(fieldErrors).length > 0) {
      return { message: 'Revisa los campos marcados e intenta de nuevo.', fieldErrors };
    }
  }

  return { message: error.message, fieldErrors: {} };
}
