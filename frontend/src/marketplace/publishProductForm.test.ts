import { COLOMBIA_GEO_BOUNDS } from '@agroconnect/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ApiError } from '../services/apiClient';
import {
  INVALID_NUMBER_MESSAGE,
  LATITUDE_HELP,
  LONGITUDE_HELP,
  describePublishFailure,
  firstInvalidField,
  isWithinColombia,
  mapIssuesToFieldErrors,
  publishFieldId,
  validatePublishForm,
  type PublishFormValues,
} from './publishProductForm';

const validValues: PublishFormValues = {
  name: 'Café de especialidad La Esperanza',
  department: 'Quindío',
  municipality: 'Salento',
  crop: 'coffee',
  certification: '',
  area: '12,5',
  productivity: '80',
  lat: '4,5339',
  lng: '-75,6811',
  contact: '',
  description: '',
  images: [],
};

function validate(overrides: Partial<PublishFormValues> = {}) {
  return validatePublishForm({ ...validValues, ...overrides });
}

function errorsOf(overrides: Partial<PublishFormValues>) {
  const result = validate(overrides);

  if (result.ok) {
    throw new Error('Se esperaba un formulario inválido');
  }

  return result.errors;
}

describe('validatePublishForm', () => {
  it('acepta coma o punto decimal y entrega números', () => {
    const withComma = validate();
    const withDot = validate({ area: '12.5', lat: '4.5339', lng: '-75.6811' });

    for (const result of [withComma, withDot]) {
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.data).toMatchObject({
          area: 12.5,
          productivity: 80,
          lat: 4.5339,
          lng: -75.6811,
          crop: 'coffee',
        });
      }
    }
  });

  it('acepta separador de miles en el área', () => {
    const result = validate({ area: '1.234,5' });

    expect(result.ok && result.data.area).toBe(1234.5);
  });

  it('recorta textos y omite lo opcional vacío', () => {
    const result = validate({
      name: '  Cosecha del valle  ',
      contact: '   ',
      description: '  ',
      certification: '',
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.name).toBe('Cosecha del valle');
      expect(result.data.contact).toBeUndefined();
      expect(result.data.description).toBeUndefined();
      expect(result.data.certification).toBeUndefined();
      expect(result.data.images).toEqual([]);
      expect(result.data.coordinates).toEqual([]);
    }
  });

  it('conserva contacto, descripción, certificación e imágenes', () => {
    const images = [{ publicId: 'agroconnect/products/a' }];
    const result = validate({
      contact: ' +57 300 000 00 00 ',
      description: ' Taza limpia ',
      certification: 'organic',
      images,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data).toMatchObject({
        contact: '+57 300 000 00 00',
        description: 'Taza limpia',
        certification: 'organic',
        images,
      });
    }
  });

  it('señala un mensaje por campo con los textos del contrato', () => {
    const errors = errorsOf({
      name: 'ab',
      department: '',
      municipality: 'x',
      area: '0',
      productivity: '101',
    });

    expect(errors.name).toBe('El nombre debe tener al menos 3 caracteres');
    expect(errors.department).toBe('El departamento debe tener al menos 2 caracteres');
    expect(errors.municipality).toBe('El municipio debe tener al menos 2 caracteres');
    expect(errors.area).toBe('El área debe ser mayor que cero');
    expect(errors.productivity).toBe('La productividad debe estar entre 0 y 100');
    expect(errors.lat).toBeUndefined();
    expect(errors.lng).toBeUndefined();
  });

  it('rechaza una productividad decimal y un área excesiva', () => {
    const errors = errorsOf({ productivity: '80,5', area: '100001' });

    expect(errors.productivity).toBe('La productividad debe ser un entero');
    expect(errors.area).toBe('El área no puede superar 100000 hectáreas');
  });

  it('pide los números vacíos como obligatorios', () => {
    const errors = errorsOf({ area: '', productivity: ' ', lat: '', lng: '' });

    expect(errors.area).toBe('El área es obligatoria');
    expect(errors.productivity).toBe('La productividad es obligatoria');
    expect(errors.lat).toBe('La latitud es obligatoria');
    expect(errors.lng).toBe('La longitud es obligatoria');
  });

  it('distingue el texto no numérico de un campo vacío', () => {
    const errors = errorsOf({
      area: 'abc',
      productivity: '8o',
      lat: 'norte',
      lng: '1e3',
    });

    expect(errors.area).toBe(INVALID_NUMBER_MESSAGE);
    expect(errors.productivity).toBe(INVALID_NUMBER_MESSAGE);
    expect(errors.lat).toBe(INVALID_NUMBER_MESSAGE);
    expect(errors.lng).toBe(INVALID_NUMBER_MESSAGE);
  });

  describe('rango de Colombia', () => {
    const { minLat, maxLat, minLng, maxLng } = COLOMBIA_GEO_BOUNDS;

    it.each([
      [minLat, minLng],
      [maxLat, maxLng],
      [minLat, maxLng],
      [maxLat, minLng],
    ])('acepta el borde (%d, %d)', (lat, lng) => {
      expect(validate({ lat: String(lat), lng: String(lng) }).ok).toBe(true);
    });

    it.each([
      ['lat', String(minLat - 0.01)],
      ['lat', String(maxLat + 0.01)],
      ['lat', '50'],
      ['lng', String(minLng - 0.01)],
      ['lng', String(maxLng + 0.01)],
      ['lng', '75,68'],
    ] as const)('rechaza %s=%s por estar fuera de Colombia', (field, value) => {
      const errors = errorsOf({ [field]: value });

      expect(errors[field]).toMatch(/\(Colombia\)/);
      expect(Object.keys(errors)).toEqual([field]);
    });

    it('recuerda el signo negativo cuando la longitud llega positiva', () => {
      expect(errorsOf({ lng: '75,68' }).lng).toContain('signo negativo');
    });

    it('muestra los límites con coma decimal en la ayuda y en el mensaje', () => {
      expect(LATITUDE_HELP).toContain('-4,2');
      expect(LATITUDE_HELP).toContain('13,3');
      expect(LONGITUDE_HELP).toContain('-79');
      expect(LONGITUDE_HELP).toContain('-66,8');
      expect(errorsOf({ lat: '50' }).lat).toContain('-4,2 y 13,3');
    });
  });

  it('rechaza más de seis imágenes', () => {
    const images = Array.from({ length: 7 }, (_, index) => ({
      publicId: `img-${index}`,
    }));

    expect(errorsOf({ images }).images).toBe('Máximo 6 imágenes por producto');
  });

  it('rechaza una opción de cultivo o certificación desconocida con un mensaje en español', () => {
    expect(errorsOf({ crop: 'tomate' }).crop).toBe('Selecciona una opción válida.');
    expect(errorsOf({ certification: 'inventada' }).certification).toBe(
      'Selecciona una opción válida.'
    );
  });
});

describe('mapIssuesToFieldErrors', () => {
  it('agrupa en `form` lo que no pertenece a un campo visible y conserva el primer mensaje', () => {
    const error = new z.ZodError([
      { code: 'custom', path: ['owner'], message: 'Primero', input: undefined },
      { code: 'custom', path: ['owner'], message: 'Segundo', input: undefined },
      { code: 'custom', path: ['images', 2, 'url'], message: 'Imagen', input: undefined },
    ]);

    expect(mapIssuesToFieldErrors(error)).toEqual({ form: 'Primero', images: 'Imagen' });
  });
});

describe('firstInvalidField', () => {
  it('devuelve el primer campo con error en el orden visual del formulario', () => {
    expect(firstInvalidField({ lng: 'x', area: 'y', description: 'z' })).toBe('area');
    expect(firstInvalidField({ images: 'x' })).toBe('images');
  });

  it('devuelve null sin errores o si solo hay un error general', () => {
    expect(firstInvalidField({})).toBeNull();
    expect(firstInvalidField({ form: 'general' })).toBeNull();
  });
});

describe('publishFieldId', () => {
  it('usa el prefijo publish- de los ids existentes', () => {
    expect(publishFieldId('lat')).toBe('publish-lat');
    expect(publishFieldId('description')).toBe('publish-description');
  });
});

describe('isWithinColombia', () => {
  it('acepta Armenia y Leticia, rechaza Madrid y el hemisferio oriental', () => {
    expect(isWithinColombia(4.5339, -75.6811)).toBe(true);
    expect(isWithinColombia(-4.2, -69.94)).toBe(true);
    expect(isWithinColombia(40.4, -3.7)).toBe(false);
    expect(isWithinColombia(4.5, 75.7)).toBe(false);
    expect(isWithinColombia(13.31, -75)).toBe(false);
  });
});

describe('describePublishFailure', () => {
  it('reparte los detalles de validación del servidor por campo', () => {
    const failure = describePublishFailure(
      new ApiError(422, 'VALIDATION_ERROR', 'Datos incompletos o inválidos', [
        'lat: La latitud debe estar entre -90 y 90',
        'images.0.url: URL inválida',
        'name: El nombre debe tener al menos 3 caracteres',
        'lat: segundo mensaje ignorado',
      ])
    );

    expect(failure.message).toBe('Revisa los campos marcados e intenta de nuevo.');
    expect(failure.fieldErrors).toEqual({
      lat: 'La latitud debe estar entre -90 y 90',
      images: 'URL inválida',
      name: 'El nombre debe tener al menos 3 caracteres',
    });
  });

  it('usa el mensaje del servidor si los detalles no corresponden a ningún campo', () => {
    const failure = describePublishFailure(
      new ApiError(422, 'VALIDATION_ERROR', 'Datos incompletos o inválidos', [
        'owner: demasiado corto',
        'sin separador',
      ])
    );

    expect(failure).toEqual({
      message: 'Datos incompletos o inválidos',
      fieldErrors: {},
    });
  });

  it('usa el mensaje del servidor en los demás errores del API', () => {
    expect(
      describePublishFailure(new ApiError(403, 'FORBIDDEN', 'No tienes permiso.'))
    ).toEqual({ message: 'No tienes permiso.', fieldErrors: {} });
    expect(
      describePublishFailure(new ApiError(422, 'VALIDATION_ERROR', 'Datos inválidos'))
    ).toEqual({ message: 'Datos inválidos', fieldErrors: {} });
  });

  it('usa un mensaje genérico ante un error desconocido', () => {
    expect(describePublishFailure(new Error('boom'))).toEqual({
      message: 'No fue posible publicar el producto. Intenta de nuevo.',
      fieldErrors: {},
    });
  });
});
