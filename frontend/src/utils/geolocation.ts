/**
 * Envoltura tipada de `navigator.geolocation`.
 *
 * La API del navegador usa callbacks y códigos numéricos; aquí se convierte en
 * una promesa que rechaza con un `GeolocationError` cuyo `reason` es un valor
 * cerrado, para que la interfaz muestre un mensaje claro por cada causa.
 */
export type GeolocationFailure = 'unsupported' | 'denied' | 'unavailable' | 'timeout';

export class GeolocationError extends Error {
  constructor(public readonly reason: GeolocationFailure) {
    super(`Geolocalización no disponible: ${reason}`);
    this.name = 'GeolocationError';
  }
}

export interface DeviceLocation {
  lat: number;
  lng: number;
  /** Radio de incertidumbre reportado por el dispositivo, en metros. */
  accuracyMeters: number;
}

/** Códigos de `GeolocationPositionError` (la interfaz no está disponible fuera del navegador). */
const FAILURE_BY_CODE: Readonly<Record<number, GeolocationFailure>> = {
  1: 'denied',
  2: 'unavailable',
  3: 'timeout',
};

const DEFAULT_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  timeout: 15_000,
  maximumAge: 60_000,
};

export function getCurrentLocation(
  options: PositionOptions = DEFAULT_OPTIONS
): Promise<DeviceLocation> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      reject(new GeolocationError('unsupported'));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) =>
        resolve({
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracyMeters: position.coords.accuracy,
        }),
      (error) =>
        reject(new GeolocationError(FAILURE_BY_CODE[error.code] ?? 'unavailable')),
      options
    );
  });
}

const FAILURE_MESSAGES: Readonly<Record<GeolocationFailure, string>> = {
  unsupported:
    'Este navegador no permite obtener la ubicación. Escribe la latitud y la longitud de tu finca.',
  denied:
    'No diste permiso para usar tu ubicación. Actívalo en los ajustes del navegador o escribe las coordenadas a mano.',
  unavailable:
    'No pudimos determinar tu ubicación. Revisa que el GPS esté encendido o escribe las coordenadas a mano.',
  timeout:
    'La ubicación tardó demasiado. Intenta de nuevo en un lugar con mejor señal o escribe las coordenadas a mano.',
};

export function describeGeolocationFailure(reason: GeolocationFailure): string {
  return FAILURE_MESSAGES[reason];
}
