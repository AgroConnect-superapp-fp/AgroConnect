// @vitest-environment jsdom
import type { ProfileSnapshot } from '@agroconnect/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../auth/context/authContext';
import type { RoleName } from '../auth/types';
import { ApiError } from '../services/apiClient';
import { getMyProfile } from '../services/profileApi';
import { publishProduct } from '../services/productsApi';
import { createAuthenticatedValue, createUser } from '../test/authFixtures';
import type { Property, PropertyImage } from '../types/property';
import { GeolocationError, getCurrentLocation } from '../utils/geolocation';
import { PublishProductScreen } from './PublishProductScreen';

vi.mock('../services/productsApi', () => ({ publishProduct: vi.fn() }));
vi.mock('../services/profileApi', () => ({ getMyProfile: vi.fn() }));
vi.mock('../services/cloudinary', () => ({
  resolveImageUrl: vi.fn(() => 'https://res.example/thumb.png'),
}));
vi.mock('../utils/geolocation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/geolocation')>()),
  getCurrentLocation: vi.fn(),
}));

const upload = vi.hoisted(() => ({
  state: {
    isUploading: false,
    progress: 0,
    error: null as string | null,
    uploadedImages: [] as PropertyImage[],
  },
  handleUpload: vi.fn(),
  reset: vi.fn(),
}));
vi.mock('../hooks/useImageUpload', () => ({
  useImageUpload: () => ({
    uploadState: upload.state,
    handleUpload: upload.handleUpload,
    reset: upload.reset,
  }),
}));

const mockedPublish = vi.mocked(publishProduct);
const mockedGetMyProfile = vi.mocked(getMyProfile);
const mockedLocation = vi.mocked(getCurrentLocation);

const profileWithoutCoordinates: ProfileSnapshot = {
  usuario: createUser('productor'),
  productor: { nombre: 'El Mirador', municipio: 'Salento', vereda: 'Boquía' },
};

const profileWithCoordinates: ProfileSnapshot = {
  usuario: createUser('productor'),
  productor: {
    nombre: 'El Mirador',
    municipio: 'Salento',
    vereda: 'Boquía',
    latitud: 4.6371,
    longitud: -75.5703,
  },
};

const onBack = vi.fn();
const onPublished = vi.fn();

function renderScreen(rol: RoleName = 'productor'): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={createAuthenticatedValue(rol)}>
        <PublishProductScreen onBack={onBack} onPublished={onPublished} />
      </AuthContext.Provider>
    </QueryClientProvider>
  );
}

function field(id: string): HTMLInputElement {
  return screen.getByTestId(id) as HTMLInputElement;
}

function type(id: string, value: string): void {
  fireEvent.change(screen.getByTestId(id), { target: { value } });
}

function fillValidForm(
  overrides: Record<string, string> = {},
  untouched: string[] = []
): void {
  const values: Record<string, string> = {
    'publish-name': 'Café de especialidad La Esperanza',
    'publish-department': 'Quindío',
    'publish-municipality': 'Salento',
    'publish-area': '12,5',
    'publish-productivity': '80',
    'publish-lat': '4,5339',
    'publish-lng': '-75,6811',
    ...overrides,
  };

  for (const [id, value] of Object.entries(values)) {
    if (!untouched.includes(id)) {
      type(id, value);
    }
  }
}

function submit(): void {
  fireEvent.click(screen.getByTestId('publish-submit'));
}

function errorTextFor(id: string): string {
  const describedBy = field(id).getAttribute('aria-describedby') ?? '';
  const errorId = describedBy.split(' ').find((token) => token.endsWith('-error'));

  return errorId ? (document.getElementById(errorId)?.textContent ?? '') : '';
}

describe('PublishProductScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    upload.state = { isUploading: false, progress: 0, error: null, uploadedImages: [] };
    mockedGetMyProfile.mockResolvedValue(profileWithoutCoordinates);
    mockedPublish.mockResolvedValue({ id: 'p-1', name: 'Café' } as Property);
  });

  afterEach(() => {
    cleanup();
  });

  describe('ubicación inicial', () => {
    it('empieza sin ninguna ciudad por defecto cuando el perfil no tiene coordenadas', async () => {
      renderScreen();
      await waitFor(() => expect(mockedGetMyProfile).toHaveBeenCalled());

      expect(field('publish-lat')).toHaveValue('');
      expect(field('publish-lng')).toHaveValue('');
    });

    it('muestra las coordenadas del perfil cuando existen', async () => {
      mockedGetMyProfile.mockResolvedValue(profileWithCoordinates);
      renderScreen();

      await waitFor(() => expect(field('publish-lat')).toHaveValue('4.6371'));
      expect(field('publish-lng')).toHaveValue('-75.5703');
    });

    it('no pisa lo que el productor ya escribió cuando el perfil llega tarde', async () => {
      let resolveProfile: (profile: ProfileSnapshot) => void = () => undefined;
      mockedGetMyProfile.mockReturnValue(
        new Promise((resolve) => {
          resolveProfile = resolve;
        })
      );
      renderScreen();

      type('publish-lat', '5,1');
      await act(async () => {
        resolveProfile(profileWithCoordinates);
      });

      await waitFor(() => expect(field('publish-lng')).toHaveValue('-75.5703'));
      expect(field('publish-lat')).toHaveValue('5,1');
    });

    it('permite borrar las coordenadas del perfil', async () => {
      mockedGetMyProfile.mockResolvedValue(profileWithCoordinates);
      renderScreen();
      await waitFor(() => expect(field('publish-lat')).toHaveValue('4.6371'));

      type('publish-lat', '');

      expect(field('publish-lat')).toHaveValue('');
    });
  });

  describe('validación con el contrato', () => {
    it('muestra un mensaje por campo, asociado con aria-describedby y aria-invalid', async () => {
      renderScreen();
      await waitFor(() => expect(mockedGetMyProfile).toHaveBeenCalled());

      type('publish-productivity', '');
      submit();

      const expected: Record<string, string> = {
        'publish-name': 'El nombre debe tener al menos 3 caracteres',
        'publish-department': 'El departamento debe tener al menos 2 caracteres',
        'publish-municipality': 'El municipio debe tener al menos 2 caracteres',
        'publish-area': 'El área es obligatoria',
        'publish-productivity': 'La productividad es obligatoria',
        'publish-lat': 'La latitud es obligatoria',
        'publish-lng': 'La longitud es obligatoria',
      };

      for (const [id, message] of Object.entries(expected)) {
        expect(field(id)).toHaveAttribute('aria-invalid', 'true');
        expect(errorTextFor(id)).toBe(message);
      }

      expect(screen.getByTestId('publish-error')).toHaveTextContent(
        'Revisa los campos marcados en rojo.'
      );
      expect(mockedPublish).not.toHaveBeenCalled();
    });

    it('mueve el foco al primer campo con error', async () => {
      renderScreen();
      await waitFor(() => expect(mockedGetMyProfile).toHaveBeenCalled());

      fillValidForm({ 'publish-name': 'ok', 'publish-lat': '' });
      submit();

      expect(field('publish-name')).toHaveFocus();
    });

    it('no marca como inválidos los campos correctos', async () => {
      renderScreen();
      await waitFor(() => expect(mockedGetMyProfile).toHaveBeenCalled());

      fillValidForm({ 'publish-area': '0' });
      submit();

      expect(field('publish-area')).toHaveAttribute('aria-invalid', 'true');
      expect(field('publish-name')).not.toHaveAttribute('aria-invalid');
      expect(field('publish-name')).not.toHaveAttribute('aria-describedby');
      expect(field('publish-lat')).not.toHaveAttribute('aria-invalid');
    });

    it('retira el error de un campo en cuanto se edita', async () => {
      renderScreen();
      await waitFor(() => expect(mockedGetMyProfile).toHaveBeenCalled());

      submit();
      expect(field('publish-name')).toHaveAttribute('aria-invalid', 'true');

      type('publish-name', 'Café del valle');

      expect(field('publish-name')).not.toHaveAttribute('aria-invalid');
      expect(field('publish-department')).toHaveAttribute('aria-invalid', 'true');
    });

    it('rechaza coordenadas fuera de Colombia con el rango y el signo de la longitud', async () => {
      renderScreen();
      await waitFor(() => expect(mockedGetMyProfile).toHaveBeenCalled());

      fillValidForm({ 'publish-lat': '50', 'publish-lng': '75,68' });
      submit();

      expect(errorTextFor('publish-lat')).toContain('entre -4,2 y 13,3 (Colombia)');
      expect(errorTextFor('publish-lng')).toContain('entre -79 y -66,8 (Colombia)');
      expect(errorTextFor('publish-lng')).toContain('signo negativo');
      expect(mockedPublish).not.toHaveBeenCalled();
    });

    it('distingue el texto que no es un número', async () => {
      renderScreen();
      await waitFor(() => expect(mockedGetMyProfile).toHaveBeenCalled());

      fillValidForm({ 'publish-area': 'doce' });
      submit();

      expect(errorTextFor('publish-area')).toBe(
        'Escribe un número válido, por ejemplo 12,5.'
      );
    });

    it('marca el campo de imágenes cuando hay más de seis', async () => {
      upload.state.uploadedImages = Array.from({ length: 7 }, (_, index) => ({
        publicId: `agroconnect/products/${index}`,
      })) as PropertyImage[];
      renderScreen();
      await waitFor(() => expect(mockedGetMyProfile).toHaveBeenCalled());

      fillValidForm();
      submit();

      expect(field('publish-images')).toHaveAttribute('aria-invalid', 'true');
      expect(errorTextFor('publish-images')).toBe('Máximo 6 imágenes por producto');
      expect(field('publish-images')).toHaveFocus();
    });
  });

  describe('envío', () => {
    it('acepta la coma decimal y envía números al API', async () => {
      renderScreen();
      await waitFor(() => expect(mockedGetMyProfile).toHaveBeenCalled());

      fillValidForm();
      type('publish-contact', ' +57 300 000 00 00 ');
      submit();

      await waitFor(() => expect(mockedPublish).toHaveBeenCalledTimes(1));
      expect(mockedPublish).toHaveBeenCalledWith({
        name: 'Café de especialidad La Esperanza',
        department: 'Quindío',
        municipality: 'Salento',
        crop: 'coffee',
        area: 12.5,
        productivity: 80,
        lat: 4.5339,
        lng: -75.6811,
        contact: '+57 300 000 00 00',
        images: [],
        coordinates: [],
      });
      expect(await screen.findByTestId('publish-pending')).toBeInTheDocument();
    });

    it('también acepta el punto decimal y el separador de miles', async () => {
      renderScreen();
      await waitFor(() => expect(mockedGetMyProfile).toHaveBeenCalled());

      fillValidForm({ 'publish-area': '1.234,5', 'publish-lat': '4.5339' });
      submit();

      await waitFor(() => expect(mockedPublish).toHaveBeenCalledTimes(1));
      expect(mockedPublish).toHaveBeenCalledWith(
        expect.objectContaining({ area: 1234.5, lat: 4.5339 })
      );
    });

    it('envía las coordenadas del perfil si el productor no las toca', async () => {
      mockedGetMyProfile.mockResolvedValue(profileWithCoordinates);
      renderScreen();
      await waitFor(() => expect(field('publish-lat')).toHaveValue('4.6371'));

      fillValidForm({}, ['publish-lat', 'publish-lng']);
      submit();

      await waitFor(() => expect(mockedPublish).toHaveBeenCalledTimes(1));
      expect(mockedPublish).toHaveBeenCalledWith(
        expect.objectContaining({ lat: 4.6371, lng: -75.5703 })
      );
    });

    it('no envía mientras se suben imágenes', async () => {
      upload.state.isUploading = true;
      renderScreen();
      await waitFor(() => expect(mockedGetMyProfile).toHaveBeenCalled());

      fillValidForm();
      fireEvent.submit(
        screen.getByTestId('publish-submit').closest('form') as HTMLFormElement
      );

      expect(screen.getByTestId('publish-error')).toHaveTextContent(
        'Espera a que terminen de subir las imágenes.'
      );
      expect(mockedPublish).not.toHaveBeenCalled();
    });

    it('reparte los errores de validación del servidor por campo', async () => {
      mockedPublish.mockRejectedValue(
        new ApiError(422, 'VALIDATION_ERROR', 'Datos incompletos o inválidos', [
          'lat: El servidor rechazó la latitud',
        ])
      );
      renderScreen();
      await waitFor(() => expect(mockedGetMyProfile).toHaveBeenCalled());

      fillValidForm();
      submit();

      await waitFor(() =>
        expect(errorTextFor('publish-lat')).toBe('El servidor rechazó la latitud')
      );
      expect(field('publish-lat')).toHaveFocus();
      expect(screen.getByTestId('publish-error')).toHaveTextContent(
        'Revisa los campos marcados e intenta de nuevo.'
      );
    });

    it('muestra el mensaje del servidor en los demás errores y permite reintentar', async () => {
      mockedPublish.mockRejectedValue(
        new ApiError(0, 'NETWORK_ERROR', 'No fue posible conectar con el servidor.')
      );
      renderScreen();
      await waitFor(() => expect(mockedGetMyProfile).toHaveBeenCalled());

      fillValidForm();
      submit();

      expect(await screen.findByTestId('publish-error')).toHaveTextContent(
        'No fue posible conectar con el servidor.'
      );
      expect(screen.getByTestId('publish-submit')).toBeEnabled();
    });

    it('usa un mensaje genérico ante un error desconocido', async () => {
      mockedPublish.mockRejectedValue(new Error('boom'));
      renderScreen();
      await waitFor(() => expect(mockedGetMyProfile).toHaveBeenCalled());

      fillValidForm();
      submit();

      expect(await screen.findByTestId('publish-error')).toHaveTextContent(
        'No fue posible publicar el producto. Intenta de nuevo.'
      );
    });
  });

  describe('«Usar mi ubicación»', () => {
    beforeEach(async () => {
      renderScreen();
      await waitFor(() => expect(mockedGetMyProfile).toHaveBeenCalled());
    });

    it('el nombre accesible del botón no incluye el emoji decorativo', () => {
      expect(screen.getByRole('button', { name: 'Usar mi ubicación' })).toBe(
        screen.getByTestId('publish-use-location')
      );
    });

    it('rellena latitud y longitud con la posición del dispositivo', async () => {
      mockedLocation.mockResolvedValue({
        lat: 4.533912345,
        lng: -75.68110004,
        accuracyMeters: 18.4,
      });
      submit();
      expect(field('publish-lat')).toHaveAttribute('aria-invalid', 'true');

      fireEvent.click(screen.getByTestId('publish-use-location'));

      await waitFor(() => expect(field('publish-lat')).toHaveValue('4.533912'));
      expect(field('publish-lng')).toHaveValue('-75.6811');
      expect(field('publish-lat')).not.toHaveAttribute('aria-invalid');
      expect(field('publish-lng')).not.toHaveAttribute('aria-invalid');
      const notice = screen.getByTestId('publish-location-notice');
      expect(notice).toHaveAttribute('role', 'status');
      expect(notice).toHaveTextContent('precisión de unos 18 m');
    });

    it('bloquea el botón mientras espera la posición', async () => {
      let resolveLocation: (value: {
        lat: number;
        lng: number;
        accuracyMeters: number;
      }) => void = () => undefined;
      mockedLocation.mockReturnValue(
        new Promise((resolve) => {
          resolveLocation = resolve;
        })
      );

      fireEvent.click(screen.getByTestId('publish-use-location'));

      const button = screen.getByTestId('publish-use-location');
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute('aria-busy', 'true');
      expect(button).toHaveTextContent('Obteniendo ubicación…');

      await act(async () => {
        resolveLocation({ lat: 4.5, lng: -75.6, accuracyMeters: 10 });
      });

      await waitFor(() =>
        expect(screen.getByTestId('publish-use-location')).toBeEnabled()
      );
      expect(screen.getByTestId('publish-use-location')).toHaveTextContent(
        'Usar mi ubicación'
      );
    });

    it('no usa una posición fuera de Colombia', async () => {
      mockedLocation.mockResolvedValue({
        lat: 40.4168,
        lng: -3.7038,
        accuracyMeters: 30,
      });

      fireEvent.click(screen.getByTestId('publish-use-location'));

      const notice = await screen.findByTestId('publish-location-notice');
      expect(notice).toHaveAttribute('role', 'alert');
      expect(notice).toHaveTextContent('fuera de Colombia');
      expect(field('publish-lat')).toHaveValue('');
      expect(field('publish-lng')).toHaveValue('');
    });

    it.each([
      ['denied', 'No diste permiso para usar tu ubicación'],
      ['unsupported', 'Este navegador no permite obtener la ubicación'],
      ['timeout', 'La ubicación tardó demasiado'],
      ['unavailable', 'No pudimos determinar tu ubicación'],
    ] as const)(
      'explica el motivo cuando la ubicación falla por «%s»',
      async (reason, text) => {
        mockedLocation.mockRejectedValue(new GeolocationError(reason));

        fireEvent.click(screen.getByTestId('publish-use-location'));

        const notice = await screen.findByTestId('publish-location-notice');
        expect(notice).toHaveAttribute('role', 'alert');
        expect(notice).toHaveTextContent(text);
        expect(field('publish-lat')).toHaveValue('');
        expect(screen.getByTestId('publish-use-location')).toBeEnabled();
      }
    );

    it('trata un error desconocido como ubicación no disponible', async () => {
      mockedLocation.mockRejectedValue(new Error('boom'));

      fireEvent.click(screen.getByTestId('publish-use-location'));

      expect(await screen.findByTestId('publish-location-notice')).toHaveTextContent(
        'No pudimos determinar tu ubicación'
      );
    });
  });

  describe('control de acceso', () => {
    it('restringe la publicación a productores y administradores', async () => {
      renderScreen('comprador_b2c');

      expect(screen.getByText('Publicación restringida')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Volver al panel' }));
      expect(onBack).toHaveBeenCalledTimes(1);
    });
  });
});
