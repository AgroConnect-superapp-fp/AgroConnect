import { describe, expect, it } from 'vitest';
import { parseDecimal } from './parseDecimal';

describe('parseDecimal', () => {
  it.each([
    ['12,5', 12.5],
    ['12.5', 12.5],
    ['1.234,5', 1234.5],
    ['1,234.5', 1234.5],
    ['1.234.567,89', 1234567.89],
    ['1,234,567.89', 1234567.89],
    ['80', 80],
    ['0,5', 0.5],
    ['0.5', 0.5],
    [',5', 0.5],
    ['.5', 0.5],
    ['12,', 12],
    ['12.', 12],
    ['007,5', 7.5],
  ])('interpreta %j como %d', (input, expected) => {
    expect(parseDecimal(input)).toBe(expected);
  });

  it('trata un único separador como decimal, también con tres cifras', () => {
    // Una latitud como "4.534" no puede leerse como 4534.
    expect(parseDecimal('4.534')).toBe(4.534);
    expect(parseDecimal('4,534')).toBe(4.534);
    expect(parseDecimal('-75.681')).toBe(-75.681);
  });

  it('trata un separador repetido y agrupado en miles como separador de miles', () => {
    expect(parseDecimal('1.234.567')).toBe(1234567);
    expect(parseDecimal('1,234,567')).toBe(1234567);
  });

  it('acepta signo, incluido el signo menos tipográfico', () => {
    expect(parseDecimal('-75,6811')).toBe(-75.6811);
    expect(parseDecimal('+3,5')).toBe(3.5);
    expect(parseDecimal('\u22124,2')).toBe(-4.2);
  });

  it('no devuelve -0', () => {
    expect(Object.is(parseDecimal('-0'), 0)).toBe(true);
    expect(Object.is(parseDecimal('-0,0'), 0)).toBe(true);
  });

  it('ignora espacios alrededor y como separador de miles', () => {
    expect(parseDecimal('  12,5  ')).toBe(12.5);
    expect(parseDecimal('1 234,5')).toBe(1234.5);
    expect(parseDecimal('1\u00a0234,5')).toBe(1234.5);
    expect(parseDecimal('1\u202f234,5')).toBe(1234.5);
    expect(parseDecimal('- 4,2')).toBe(-4.2);
  });

  it.each(['', '   ', '\t\n'])('devuelve null para el texto vacío %j', (input) => {
    expect(parseDecimal(input)).toBeNull();
  });

  it.each([
    'abc',
    '12a',
    'a12',
    '1e3',
    '0x10',
    'Infinity',
    'NaN',
    '12,5 ha',
    '--5',
    '5-',
    '+-5',
    '-',
    '+',
    '.',
    ',',
    ',.',
    '12.34.56',
    '12,5,3',
    '1.2345.678',
    '1234.567,8',
    '1.2.3,4',
    '1,234.5,6',
    '٣',
  ])('devuelve null para el texto no numérico %j', (input) => {
    expect(parseDecimal(input)).toBeNull();
  });

  it('devuelve null si el número no es finito', () => {
    expect(parseDecimal('9'.repeat(400))).toBeNull();
  });
});
