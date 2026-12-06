import { describe, expect, it } from 'vitest';
import { ApiError } from '../../services/apiClient';
import { resolveRegisterError, stepForField } from './registerErrors';

const conflict = (code: string, message: string, status = 409) =>
  new ApiError(status, code, message);

describe('stepForField', () => {
  it.each([
    ['nombre', 1],
    ['documento', 1],
    ['correo', 1],
    ['celular', 1],
    ['finca-nombre', 2],
    ['finca-vereda', 2],
    ['empresa-nit', 2],
    ['empresa-razonSocial', 2],
    ['transportista-placa', 2],
    ['transportista-capacidadKg', 2],
    ['password', 3],
    ['confirmarPassword', 3],
    ['aceptaTratamientoDatos', 3],
  ])('el campo %s pertenece al paso %d', (field, step) => {
    expect(stepForField(field)).toBe(step);
  });

  it.each(['rol', 'form', '', 'finca', 'otra-cosa'])(
    'el campo %j no pertenece a ningún paso',
    (field) => {
      expect(stepForField(field)).toBeNull();
    }
  );
});

describe('resolveRegisterError', () => {
  describe('duplicados', () => {
    it.each([
      ['EMAIL_ALREADY_EXISTS', 'El correo ya se encuentra registrado', 'correo', 1],
      [
        'DOCUMENT_ALREADY_EXISTS',
        'El documento ya se encuentra registrado',
        'documento',
        1,
      ],
      ['PHONE_ALREADY_EXISTS', 'El celular ya se encuentra registrado', 'celular', 1],
      ['NIT_ALREADY_EXISTS', 'El NIT ya se encuentra registrado', 'empresa-nit', 2],
    ] as const)('%s señala el campo %s en el paso %d', (code, message, field, step) => {
      expect(
        resolveRegisterError(conflict(code, message), { role: 'comprador_b2b' })
      ).toEqual({
        step,
        fieldErrors: { [field]: message },
        generalError: null,
      });
    });

    it('la placa repetida (CONFLICT) señala la placa del transportista en el paso 2', () => {
      expect(
        resolveRegisterError(conflict('CONFLICT', 'La placa ya está registrada'), {
          role: 'transportista',
        })
      ).toEqual({
        step: 2,
        fieldErrors: { 'transportista-placa': 'La placa ya está registrada' },
        generalError: null,
      });
    });

    it('un CONFLICT fuera del rol transportista se muestra como error general', () => {
      expect(
        resolveRegisterError(conflict('CONFLICT', 'Conflicto'), { role: 'productor' })
      ).toEqual({ fieldErrors: {}, generalError: 'Conflicto' });
    });

    it('USER_ALREADY_EXISTS muestra el mensaje del servidor sin cambiar de paso', () => {
      const resolution = resolveRegisterError(
        conflict(
          'USER_ALREADY_EXISTS',
          'Ya existe un usuario con los datos suministrados'
        ),
        { role: 'productor' }
      );

      expect(resolution).toEqual({
        fieldErrors: {},
        generalError: 'Ya existe un usuario con los datos suministrados',
      });
      expect(resolution.step).toBeUndefined();
    });
  });

  describe('rol', () => {
    it.each([
      ['ROLE_NOT_FOUND', 422],
      ['ROLE_NOT_ALLOWED', 403],
    ])(
      '%s explica que hay que elegir otro perfil, sin exponer el rol interno',
      (code, status) => {
        const resolution = resolveRegisterError(
          new ApiError(status, code, 'El rol "administrador" no está disponible'),
          { role: 'productor' }
        );

        expect(resolution.generalError).toContain('Cambiar de perfil');
        expect(resolution.generalError).not.toContain('administrador');
        expect(resolution.fieldErrors).toEqual({});
      }
    );
  });

  describe('VALIDATION_ERROR', () => {
    it('reparte los detalles por campo con las claves del formulario', () => {
      const resolution = resolveRegisterError(
        new ApiError(422, 'VALIDATION_ERROR', 'Datos incompletos o inválidos', [
          'empresa.razonSocial: La razón social debe tener al menos 3 caracteres',
          'transportista.capacidadKg: La capacidad debe ser mayor que cero',
        ]),
        { role: 'comprador_b2b' }
      );

      expect(resolution.fieldErrors).toEqual({
        'empresa-razonSocial': 'La razón social debe tener al menos 3 caracteres',
        'transportista-capacidadKg': 'La capacidad debe ser mayor que cero',
      });
      expect(resolution.generalError).toBe(
        'Revisa los campos marcados e intenta de nuevo.'
      );
    });

    it.each([
      [['password: Muy corta', 'empresa.nit: NIT inválido'], 2],
      [['finca.nombre: Muy corto', 'correo: Correo inválido', 'password: x'], 1],
      [['password: Muy corta'], 3],
    ])('vuelve al primer paso con errores (%j → paso %d)', (details, step) => {
      const resolution = resolveRegisterError(
        new ApiError(422, 'VALIDATION_ERROR', 'Datos incompletos o inválidos', details),
        { role: 'productor' }
      );

      expect(resolution.step).toBe(step);
    });

    it('conserva el paso actual si los errores no son de ningún campo del formulario', () => {
      const resolution = resolveRegisterError(
        new ApiError(422, 'VALIDATION_ERROR', 'Datos incompletos o inválidos', [
          'rol: Invalid option',
        ]),
        { role: 'productor' }
      );

      expect(resolution.step).toBeUndefined();
      expect(resolution.fieldErrors).toEqual({ rol: 'Invalid option' });
    });

    it('sin detalles muestra el mensaje del servidor', () => {
      expect(
        resolveRegisterError(
          new ApiError(422, 'VALIDATION_ERROR', 'Debe autorizar el tratamiento de datos'),
          { role: 'productor' }
        )
      ).toEqual({
        fieldErrors: {},
        generalError: 'Debe autorizar el tratamiento de datos',
      });
    });
  });

  describe('otros errores', () => {
    it('RATE_LIMITED pide esperar', () => {
      expect(
        resolveRegisterError(new ApiError(429, 'RATE_LIMITED', 'x'), {
          role: 'productor',
        })
      ).toEqual({
        fieldErrors: {},
        generalError: 'Demasiados intentos. Espera unos minutos e intenta de nuevo.',
      });
    });

    it.each([
      [new ApiError(0, 'NETWORK_ERROR', 'No fue posible conectar con el servidor.')],
      [new ApiError(503, 'SERVICE_UNAVAILABLE', 'Servicio no disponible.')],
      [new ApiError(500, 'INTERNAL_ERROR', 'Error inesperado.')],
    ])('muestra el mensaje de %s', (error) => {
      expect(resolveRegisterError(error, { role: 'productor' })).toEqual({
        fieldErrors: {},
        generalError: error.message,
      });
    });

    it('un error que no viene del API usa un mensaje genérico', () => {
      expect(resolveRegisterError(new Error('boom'), { role: 'productor' })).toEqual({
        fieldErrors: {},
        generalError: 'Ocurrió un error inesperado. Intenta de nuevo.',
      });
    });
  });
});
