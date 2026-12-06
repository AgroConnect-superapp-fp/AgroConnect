import { useState, type FormEvent } from 'react';
import { Button } from '../auth/components/Button';
import { FormField } from '../auth/components/FormField';
import { useAuth } from '../auth/context/useAuth';
import { useImageUpload } from '../hooks/useImageUpload';
import { resolveImageUrl } from '../services/cloudinary';
import { publishProduct } from '../services/productsApi';
import type { MyProfile } from '../services/profileApi';
import { useProfile } from '../shared/api/hooks/useProfile';
import { Field } from '../shared/ui/Field';
import {
  CERTIFICATION_CATALOG,
  CROP_CATALOG,
  type CertificationType,
  type CropType,
  type Property,
} from '../types/property';
import {
  GeolocationError,
  describeGeolocationFailure,
  getCurrentLocation,
} from '../utils/geolocation';
import {
  LATITUDE_HELP,
  LONGITUDE_HELP,
  describePublishFailure,
  firstInvalidField,
  isWithinColombia,
  publishFieldId,
  validatePublishForm,
  type PublishFieldErrors,
  type PublishFieldKey,
} from './publishProductForm';

interface PublishProductScreenProps {
  onBack: () => void;
  onPublished: (product: Property) => void;
}

const CROP_OPTIONS = Object.entries(CROP_CATALOG) as [
  CropType,
  (typeof CROP_CATALOG)[CropType],
][];

const CERTIFICATION_OPTIONS = Object.entries(CERTIFICATION_CATALOG) as [
  CertificationType,
  (typeof CERTIFICATION_CATALOG)[CertificationType],
][];

/** Coordenadas guardadas en el perfil del productor, si existen las dos. */
function profileCoordinates(
  profile: MyProfile | undefined
): { lat: string; lng: string } | null {
  const farm = profile?.productor;

  if (farm?.latitud === undefined || farm.longitud === undefined) {
    return null;
  }

  return { lat: String(farm.latitud), lng: String(farm.longitud) };
}

/** Atributos de accesibilidad de un control con mensaje de error propio. */
function errorAria(
  id: string,
  error: string | undefined
): { 'aria-invalid'?: true; 'aria-describedby'?: string } {
  return error ? { 'aria-invalid': true, 'aria-describedby': `${id}-error` } : {};
}

function controlClassName(error: string | undefined): string {
  return `w-full rounded-lg border px-3.5 py-2.5 text-base text-gray-900 outline-none transition focus:ring-2 ${
    error
      ? 'border-red-500 focus:border-red-500 focus:ring-red-200'
      : 'border-gray-300 focus:border-agro-green focus:ring-agro-green/25'
  }`;
}

interface LocationNotice {
  tone: 'success' | 'error';
  text: string;
}

/** Las coordenadas se escriben con punto y sin ceros sobrantes: "4.5339". */
function formatCoordinate(value: number): string {
  return String(Number(value.toFixed(6)));
}

function focusField(key: PublishFieldKey | null): void {
  if (key) {
    document.getElementById(publishFieldId(key))?.focus();
  }
}

export function PublishProductScreen({
  onBack,
  onPublished,
}: PublishProductScreenProps): React.ReactElement {
  const { usuario } = useAuth();
  const { data: profile } = useProfile();
  const [name, setName] = useState('');
  const [department, setDepartment] = useState('');
  const [municipality, setMunicipality] = useState('');
  const [crop, setCrop] = useState<CropType>('coffee');
  const [area, setArea] = useState('');
  const [productivity, setProductivity] = useState('80');
  const [certification, setCertification] = useState<CertificationType | ''>('');
  // `null` = el productor aún no escribió nada: se muestran las coordenadas de
  // su perfil si existen. Nunca hay una ubicación por defecto.
  const [latInput, setLatInput] = useState<string | null>(null);
  const [lngInput, setLngInput] = useState<string | null>(null);
  const [contact, setContact] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<PublishFieldErrors>({});
  const [locating, setLocating] = useState(false);
  const [locationNotice, setLocationNotice] = useState<LocationNotice | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [publishedProduct, setPublishedProduct] = useState<Property | null>(null);
  const { uploadState, handleUpload, reset } = useImageUpload('agroconnect/products', [
    'marketplace',
  ]);

  const savedCoordinates = profileCoordinates(profile);
  const lat = latInput ?? savedCoordinates?.lat ?? '';
  const lng = lngInput ?? savedCoordinates?.lng ?? '';

  if (!usuario) {
    return <div className="p-8 text-center text-gray-600">Cargando tu sesión…</div>;
  }

  if (usuario.rol !== 'productor' && usuario.rol !== 'administrador') {
    return (
      <div className="mx-auto max-w-xl px-4 py-10">
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
          <h1 className="text-xl font-bold text-amber-950">Publicación restringida</h1>
          <p className="mt-2 text-sm text-amber-900">
            Solo las cuentas de productor pueden publicar cosechas. Tu rol actual es{' '}
            <strong>{usuario.rol}</strong>.
          </p>
          <Button variant="ghost" className="mt-4" onClick={onBack}>
            Volver al panel
          </Button>
        </div>
      </div>
    );
  }

  /** Al editar un campo se retira su error: el siguiente envío lo vuelve a evaluar. */
  function clearFieldError(...keys: PublishFieldKey[]): void {
    setFieldErrors((current) => {
      if (keys.every((key) => current[key] === undefined)) {
        return current;
      }

      const next = { ...current };
      for (const key of keys) {
        delete next[key];
      }
      return next;
    });
  }

  function editing(
    key: PublishFieldKey,
    setValue: (value: string) => void
  ): (value: string) => void {
    return (value) => {
      setValue(value);
      clearFieldError(key);
    };
  }

  async function handleUseLocation(): Promise<void> {
    setLocating(true);
    setLocationNotice(null);

    try {
      const position = await getCurrentLocation();

      if (!isWithinColombia(position.lat, position.lng)) {
        setLocationNotice({
          tone: 'error',
          text: 'Tu ubicación actual está fuera de Colombia, así que no la usamos. Escribe las coordenadas de tu finca.',
        });
        return;
      }

      setLatInput(formatCoordinate(position.lat));
      setLngInput(formatCoordinate(position.lng));
      clearFieldError('lat', 'lng');
      setLocationNotice({
        tone: 'success',
        text: `Ubicación aplicada, con una precisión de unos ${Math.round(position.accuracyMeters)} m. Revisa que corresponda a tu finca.`,
      });
    } catch (caught) {
      setLocationNotice({
        tone: 'error',
        text: describeGeolocationFailure(
          caught instanceof GeolocationError ? caught.reason : 'unavailable'
        ),
      });
    } finally {
      setLocating(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    setFieldErrors({});

    const validation = validatePublishForm({
      name,
      department,
      municipality,
      crop,
      certification,
      area,
      productivity,
      lat,
      lng,
      contact,
      description,
      images: uploadState.uploadedImages,
    });

    if (!validation.ok) {
      setFieldErrors(validation.errors);
      setError(validation.errors.form ?? 'Revisa los campos marcados en rojo.');
      focusField(firstInvalidField(validation.errors));
      return;
    }

    if (uploadState.isUploading) {
      setError('Espera a que terminen de subir las imágenes.');
      return;
    }

    setSubmitting(true);
    try {
      const product = await publishProduct(validation.data);
      setPublishedProduct(product);
    } catch (caught) {
      const failure = describePublishFailure(caught);
      setFieldErrors(failure.fieldErrors);
      setError(failure.message);
      focusField(firstInvalidField(failure.fieldErrors));
    } finally {
      setSubmitting(false);
    }
  }

  if (publishedProduct) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gradient-to-b from-emerald-50 via-white to-amber-50 px-4">
        <div
          data-testid="publish-pending"
          className="w-full max-w-xl rounded-2xl border border-emerald-200 bg-white p-6 shadow-sm sm:p-8"
        >
          <div className="text-4xl" aria-hidden="true">
            📝
          </div>
          <h1 className="mt-3 text-2xl font-bold text-gray-900">
            Publicación enviada a revisión
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-gray-600">
            Tu cosecha <strong>{publishedProduct.name}</strong> quedó pendiente de
            revisión por un administrador. Aparecerá en el marketplace cuando sea
            aprobada.
          </p>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <Button
              type="button"
              data-testid="publish-go-marketplace"
              onClick={() => onPublished(publishedProduct)}
            >
              Ir al marketplace
            </Button>
            <Button type="button" variant="ghost" onClick={onBack}>
              Volver al panel
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-emerald-50 via-white to-amber-50">
      <main className="mx-auto max-w-3xl px-4 py-8">
        <button
          type="button"
          onClick={onBack}
          className="mb-4 min-h-12 rounded-lg px-2 text-sm font-semibold text-agro-green hover:bg-emerald-50"
        >
          ← Volver al panel
        </button>

        <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-sm sm:p-8">
          <h1 className="text-2xl font-bold text-gray-900">Publicar una cosecha</h1>
          <p className="mt-1 text-sm text-gray-600">
            Los datos quedarán en revisión antes de aparecer en el marketplace. Las
            imágenes se suben a Cloudinary antes de publicar.
          </p>

          <form
            className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2"
            onSubmit={handleSubmit}
            noValidate
          >
            <div className="sm:col-span-2">
              <FormField
                id="publish-name"
                label="Nombre del producto o finca"
                value={name}
                onChange={editing('name', setName)}
                error={fieldErrors.name}
                placeholder="Ej. Café de especialidad La Esperanza"
                maxLength={160}
              />
            </div>

            <FormField
              id="publish-department"
              label="Departamento"
              value={department}
              onChange={editing('department', setDepartment)}
              error={fieldErrors.department}
              placeholder="Quindío"
              maxLength={120}
            />
            <FormField
              id="publish-municipality"
              label="Municipio"
              value={municipality}
              onChange={editing('municipality', setMunicipality)}
              error={fieldErrors.municipality}
              placeholder="Salento"
              maxLength={120}
            />

            <Field id="publish-crop" label="Cultivo" error={fieldErrors.crop}>
              <select
                id="publish-crop"
                data-testid="publish-crop"
                value={crop}
                onChange={(event) => {
                  setCrop(event.target.value as CropType);
                  clearFieldError('crop');
                }}
                {...errorAria('publish-crop', fieldErrors.crop)}
                className={`min-h-12 ${controlClassName(fieldErrors.crop)}`}
              >
                {CROP_OPTIONS.map(([value, info]) => (
                  <option key={value} value={value}>
                    {info.emoji} {info.displayName}
                  </option>
                ))}
              </select>
            </Field>

            <Field
              id="publish-certification"
              label="Certificación"
              error={fieldErrors.certification}
            >
              <select
                id="publish-certification"
                data-testid="publish-certification"
                value={certification}
                onChange={(event) => {
                  setCertification(event.target.value as CertificationType | '');
                  clearFieldError('certification');
                }}
                {...errorAria('publish-certification', fieldErrors.certification)}
                className={`min-h-12 ${controlClassName(fieldErrors.certification)}`}
              >
                <option value="">Sin certificación</option>
                {CERTIFICATION_OPTIONS.map(([value, info]) => (
                  <option key={value} value={value}>
                    {info.emoji} {info.displayName}
                  </option>
                ))}
              </select>
            </Field>

            <FormField
              id="publish-area"
              label="Área (hectáreas)"
              value={area}
              onChange={editing('area', setArea)}
              error={fieldErrors.area}
              inputMode="decimal"
              placeholder="12,5"
            />
            <FormField
              id="publish-productivity"
              label="Productividad (%)"
              value={productivity}
              onChange={editing('productivity', setProductivity)}
              error={fieldErrors.productivity}
              inputMode="decimal"
              placeholder="80"
            />
            <FormField
              id="publish-lat"
              label="Latitud"
              value={lat}
              onChange={editing('lat', setLatInput)}
              error={fieldErrors.lat}
              help={LATITUDE_HELP}
              inputMode="decimal"
            />
            <FormField
              id="publish-lng"
              label="Longitud"
              value={lng}
              onChange={editing('lng', setLngInput)}
              error={fieldErrors.lng}
              help={LONGITUDE_HELP}
              inputMode="decimal"
            />

            <div className="sm:col-span-2 flex flex-col gap-2">
              <Button
                type="button"
                variant="ghost"
                className="self-start"
                data-testid="publish-use-location"
                loading={locating}
                onClick={() => void handleUseLocation()}
              >
                {locating ? (
                  'Obteniendo ubicación…'
                ) : (
                  <>
                    <span aria-hidden="true">📍</span> Usar mi ubicación
                  </>
                )}
              </Button>
              {/* La región existe siempre: los lectores de pantalla solo anuncian
                  de forma fiable el texto que cambia dentro de una región ya presente. */}
              <div aria-live="polite">
                {locationNotice && (
                  <p
                    role={locationNotice.tone === 'error' ? 'alert' : 'status'}
                    data-testid="publish-location-notice"
                    className={`text-sm font-medium ${
                      locationNotice.tone === 'error'
                        ? 'text-red-600'
                        : 'text-emerald-800'
                    }`}
                  >
                    {locationNotice.text}
                  </p>
                )}
              </div>
            </div>

            <FormField
              id="publish-contact"
              label="Contacto"
              value={contact}
              onChange={editing('contact', setContact)}
              error={fieldErrors.contact}
              placeholder="+57 300 000 00 00"
              maxLength={60}
            />

            <div className="sm:col-span-2">
              <Field
                id="publish-description"
                label="Descripción"
                error={fieldErrors.description}
              >
                <textarea
                  id="publish-description"
                  data-testid="publish-description"
                  value={description}
                  onChange={(event) => {
                    setDescription(event.target.value);
                    clearFieldError('description');
                  }}
                  maxLength={2000}
                  rows={4}
                  {...errorAria('publish-description', fieldErrors.description)}
                  className={controlClassName(fieldErrors.description)}
                />
              </Field>
            </div>

            <div className="sm:col-span-2 rounded-xl border border-dashed border-emerald-300 bg-emerald-50/60 p-4">
              <label
                htmlFor="publish-images"
                className="text-sm font-semibold text-gray-800"
              >
                Imágenes (máximo 6)
              </label>
              <input
                id="publish-images"
                data-testid="publish-images"
                type="file"
                accept="image/jpeg,image/png,image/webp,image/avif"
                multiple
                className="mt-2 block w-full text-sm text-gray-700"
                {...errorAria('publish-images', fieldErrors.images)}
                onChange={(event) => {
                  if (event.target.files && event.target.files.length > 0) {
                    void handleUpload(event.target.files);
                  }
                }}
              />
              {fieldErrors.images && (
                <p
                  id="publish-images-error"
                  role="alert"
                  className="mt-2 text-sm font-medium text-red-600"
                >
                  {fieldErrors.images}
                </p>
              )}
              {uploadState.isUploading && (
                <p className="mt-2 text-sm text-emerald-800">
                  Subiendo imágenes… {uploadState.progress}%
                </p>
              )}
              {uploadState.error && (
                <p role="alert" className="mt-2 text-sm font-medium text-red-600">
                  {uploadState.error}
                </p>
              )}
              {uploadState.uploadedImages.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {uploadState.uploadedImages.map((image) => (
                    <img
                      key={image.publicId}
                      src={image.url ?? resolveImageUrl(image.publicId, 'thumbnail')}
                      alt={image.alt ?? 'Imagen del producto'}
                      className="h-20 w-20 rounded-lg object-cover"
                    />
                  ))}
                  <button
                    type="button"
                    onClick={reset}
                    className="min-h-20 rounded-lg border border-gray-300 px-3 text-xs font-semibold text-gray-600 hover:bg-white"
                  >
                    Quitar imágenes
                  </button>
                </div>
              )}
            </div>

            {error && (
              <p
                role="alert"
                data-testid="publish-error"
                className="sm:col-span-2 text-sm font-medium text-red-600"
              >
                {error}
              </p>
            )}

            <div className="sm:col-span-2 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <Button type="button" variant="ghost" onClick={onBack}>
                Cancelar
              </Button>
              <Button
                type="submit"
                data-testid="publish-submit"
                loading={submitting}
                disabled={uploadState.isUploading}
              >
                Publicar producto
              </Button>
            </div>
          </form>
        </div>
      </main>
    </div>
  );
}
