import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GeolocationError,
  describeGeolocationFailure,
  getCurrentLocation,
  type GeolocationFailure,
} from './geolocation';

type SuccessCallback = (position: unknown) => void;
type ErrorCallback = (error: { code: number }) => void;

function stubGeolocation(
  getCurrentPosition: (
    success: SuccessCallback,
    failure: ErrorCallback,
    options?: PositionOptions
  ) => void
): void {
  vi.stubGlobal('navigator', { geolocation: { getCurrentPosition } });
}

describe('getCurrentLocation', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('devuelve latitud, longitud y precisión del dispositivo', async () => {
    const getCurrentPosition = vi.fn((success: SuccessCallback) =>
      success({ coords: { latitude: 4.5339, longitude: -75.6811, accuracy: 18.4 } })
    );
    stubGeolocation(getCurrentPosition);

    await expect(getCurrentLocation()).resolves.toEqual({
      lat: 4.5339,
      lng: -75.6811,
      accuracyMeters: 18.4,
    });
    expect(getCurrentPosition).toHaveBeenCalledWith(
      expect.any(Function),
      expect.any(Function),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 }
    );
  });

  it('permite cambiar las opciones de la petición', async () => {
    const getCurrentPosition = vi.fn((success: SuccessCallback) =>
      success({ coords: { latitude: 1, longitude: -70, accuracy: 5 } })
    );
    stubGeolocation(getCurrentPosition);

    await getCurrentLocation({ timeout: 1_000 });

    expect(getCurrentPosition).toHaveBeenCalledWith(
      expect.any(Function),
      expect.any(Function),
      { timeout: 1_000 }
    );
  });

  it.each<[number, GeolocationFailure]>([
    [1, 'denied'],
    [2, 'unavailable'],
    [3, 'timeout'],
    [99, 'unavailable'],
  ])('traduce el código de error %d a «%s»', async (code, reason) => {
    stubGeolocation((_success, failure) => failure({ code }));

    const rejection = getCurrentLocation();

    await expect(rejection).rejects.toBeInstanceOf(GeolocationError);
    await expect(rejection).rejects.toMatchObject({ reason });
  });

  it('rechaza como «unsupported» si el navegador no ofrece geolocalización', async () => {
    vi.stubGlobal('navigator', {});

    await expect(getCurrentLocation()).rejects.toMatchObject({
      name: 'GeolocationError',
      reason: 'unsupported',
    });
  });

  it('rechaza como «unsupported» fuera de un navegador', async () => {
    vi.stubGlobal('navigator', undefined);

    await expect(getCurrentLocation()).rejects.toMatchObject({ reason: 'unsupported' });
  });
});

describe('describeGeolocationFailure', () => {
  it.each<[GeolocationFailure, RegExp]>([
    ['unsupported', /no permite obtener la ubicación/],
    ['denied', /No diste permiso/],
    ['unavailable', /GPS esté encendido/],
    ['timeout', /tardó demasiado/],
  ])('explica «%s» y ofrece escribir las coordenadas', (reason, expected) => {
    const message = describeGeolocationFailure(reason);

    expect(message).toMatch(expected);
    expect(message).toMatch(/latitud|coordenadas/);
  });
});
