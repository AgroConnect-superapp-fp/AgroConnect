import { DatabaseError } from 'pg';
import { summarizeError } from '../../../src/shared/errors/errorSummary';

describe('summarizeError', () => {
  it('conserva el tipo y el código y descarta el mensaje y los datos del error', () => {
    const error = Object.assign(new Error('550 5.1.1 <agricultora@example.com>: no existe'), {
      code: 'EENVELOPE',
      rejected: ['agricultora@example.com'],
      response: '550 usuario desconocido',
    });

    const summary = summarizeError(error);

    expect(summary).toEqual({ name: 'Error', code: 'EENVELOPE' });
    expect(JSON.stringify(summary)).not.toContain('example.com');
  });

  it('usa el nombre de la clase y no el `name` interno de pg', () => {
    const error = new DatabaseError('canceling statement due to statement timeout', 109, 'error');
    error.code = '57014';

    expect(error.name).toBe('error');
    expect(summarizeError(error)).toEqual({ name: 'DatabaseError', code: '57014' });
  });

  it('acepta códigos numéricos y omite el código cuando no hay', () => {
    expect(summarizeError(Object.assign(new TypeError('x'), { code: 12 }))).toEqual({
      name: 'TypeError',
      code: '12',
    });
    expect(summarizeError(new RangeError('x'))).toEqual({ name: 'RangeError' });
  });

  it('recurre al `name` cuando el objeto no tiene una clase propia', () => {
    expect(summarizeError({ name: 'ErrorDeUnTercero', code: 'E1' })).toEqual({
      name: 'ErrorDeUnTercero',
      code: 'E1',
    });
    expect(summarizeError(Object.create(null) as object)).toEqual({ name: 'Error' });
  });

  it('describe los valores que no son objetos por su tipo', () => {
    expect(summarizeError('boom')).toEqual({ name: 'string' });
    expect(summarizeError(undefined)).toEqual({ name: 'undefined' });
    expect(summarizeError(null)).toEqual({ name: 'object' });
  });
});
