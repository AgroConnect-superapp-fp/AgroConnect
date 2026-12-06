import { describe, expect, it } from 'vitest';
import { getContrastRatio, getContrastTextColor } from './colorContrast';

describe('getContrastTextColor', () => {
  it('usa texto blanco sobre fondos oscuros', () => {
    expect(getContrastTextColor('#8B4513')).toBe('#ffffff');
    expect(getContrastTextColor('#228B22')).toBe('#111827');
  });

  it('usa texto oscuro sobre fondos claros', () => {
    expect(getContrastTextColor('#FFD700')).toBe('#111827');
    expect(getContrastTextColor('#DAA520')).toBe('#111827');
    expect(getContrastTextColor('#fff')).toBe('#111827');
  });

  it('cae a texto oscuro con un color inválido', () => {
    expect(getContrastTextColor('no-es-color')).toBe('#111827');
  });
});

describe('getContrastRatio', () => {
  it('calcula los extremos y es simétrica', () => {
    expect(getContrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(getContrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
    expect(getContrastRatio('#fff', '#000')).toBeCloseTo(21, 5);
    expect(getContrastRatio('#2e7d32', '#ffffff')).toBe(
      getContrastRatio('#ffffff', '#2e7d32')
    );
  });

  it('devuelve null con un color inválido', () => {
    expect(getContrastRatio('no-es-color', '#ffffff')).toBeNull();
    expect(getContrastRatio('#ffffff', '#12')).toBeNull();
  });

  // Valores hex de la paleta de Tailwind 4 que usa el proyecto (resueltos en el
  // CSS del build). WCAG 1.4.11 exige 3:1 al contorno de un control de formulario.
  it('el borde de Input pasa de 1,47:1 (gray-300) a 4,84:1 (gray-500)', () => {
    expect(getContrastRatio('#d1d5dc', '#ffffff')).toBeCloseTo(1.47, 2);
    expect(getContrastRatio('#99a1af', '#ffffff')).toBeCloseTo(2.6, 2);
    expect(getContrastRatio('#6a7282', '#ffffff')).toBeCloseTo(4.84, 2);
    expect(getContrastRatio('#6a7282', '#ffffff') ?? 0).toBeGreaterThanOrEqual(3);
  });
});
