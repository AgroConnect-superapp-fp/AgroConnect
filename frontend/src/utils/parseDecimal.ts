const GROUPED_BY_DOT = /^\d{1,3}(?:\.\d{3})+$/;
const GROUPED_BY_COMMA = /^\d{1,3}(?:,\d{3})+$/;

function isGrouped(integerPart: string, separator: '.' | ','): boolean {
  return (separator === '.' ? GROUPED_BY_DOT : GROUPED_BY_COMMA).test(integerPart);
}

function stripGrouping(integerPart: string, separator: '.' | ','): string {
  return integerPart.split(separator).join('');
}

function parseUnsigned(body: string): number | null {
  if (!/^[\d.,]+$/.test(body)) {
    return null;
  }

  const lastDot = body.lastIndexOf('.');
  const lastComma = body.lastIndexOf(',');
  let integerPart = body;
  let fractionPart = '';

  if (lastDot !== -1 && lastComma !== -1) {
    const decimalIndex = Math.max(lastDot, lastComma);
    const groupSeparator = decimalIndex === lastComma ? '.' : ',';

    integerPart = body.slice(0, decimalIndex);
    fractionPart = body.slice(decimalIndex + 1);

    if (!isGrouped(integerPart, groupSeparator)) {
      return null;
    }

    integerPart = stripGrouping(integerPart, groupSeparator);
  } else if (lastDot !== -1 || lastComma !== -1) {
    const separator = lastDot !== -1 ? '.' : ',';
    const parts = body.split(separator);

    if (parts.length === 2) {
      [integerPart = '', fractionPart = ''] = parts;
    } else if (isGrouped(body, separator)) {
      integerPart = stripGrouping(body, separator);
    } else {
      return null;
    }
  }

  if (integerPart === '' && fractionPart === '') {
    return null;
  }

  const value = Number(`${integerPart || '0'}.${fractionPart || '0'}`);

  return Number.isFinite(value) ? value : null;
}

/**
 * Convierte el texto de un campo numérico escrito a mano en un `number`.
 *
 * En Colombia la coma es el separador decimal y el punto agrupa miles
 * ("1.234,5"), pero en el teléfono, en el GPS y en la mayoría de los ejemplos
 * se escribe con punto ("4.5339"). `Number("12,5")` es `NaN`, así que los
 * formularios no pueden usarlo directamente.
 *
 * Reglas:
 * - Los espacios se ignoran (también como separador de miles: "1 234,5").
 * - Con coma y punto a la vez, el último es el decimal y el otro agrupa miles.
 * - Con un solo separador, una sola vez, ese separador es decimal ("4.534" es
 *   4,534 y no 4534: así se escriben las coordenadas).
 * - Con un solo separador repetido, agrupa miles y debe formar grupos de tres
 *   cifras ("1.234.567").
 * - Notación científica, letras u otros símbolos devuelven `null`.
 *
 * @returns el número, o `null` si el texto está vacío o no es un número válido.
 */
export function parseDecimal(input: string): number | null {
  const text = input.replace(/\s+/g, '').replace(/\u2212/g, '-');
  const match = /^([+-]?)(.+)$/.exec(text);

  if (!match) {
    return null;
  }

  const value = parseUnsigned(match[2] ?? '');

  if (value === null) {
    return null;
  }

  // `-0` rompe las comparaciones con `Object.is` y no aporta nada al usuario.
  return match[1] === '-' && value !== 0 ? -value : value;
}
