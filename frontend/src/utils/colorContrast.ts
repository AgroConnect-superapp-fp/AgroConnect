/**
 * Contraste de color según WCAG 2.x.
 *
 * Se usa en badges dinámicos (color por cultivo) donde una clase fija de
 * Tailwind no puede garantizar el contraste para todos los colores, y para
 * verificar el contraste de los tokens de la interfaz (por ejemplo, el borde de
 * `Input`, que WCAG 1.4.11 exige a 3:1).
 */

/** Canales sRGB (0–1) de un color hex de 3 o 6 dígitos; `null` si no es válido. */
function parseHex(hex: string): [number, number, number] | null {
  const normalized = hex.replace('#', '');
  const expanded =
    normalized.length === 3
      ? normalized
          .split('')
          .map((char) => `${char}${char}`)
          .join('')
      : normalized;

  if (!/^[0-9a-f]{6}$/i.test(expanded)) {
    return null;
  }

  return [0, 2, 4].map(
    (offset) => Number.parseInt(expanded.slice(offset, offset + 2), 16) / 255
  ) as [number, number, number];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const linear = (channel: number): number =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;

  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/**
 * Relación de contraste entre dos colores hex (de 1 a 21).
 * Devuelve `null` si alguno no es un hex válido.
 */
export function getContrastRatio(foreground: string, background: string): number | null {
  const first = parseHex(foreground);
  const second = parseHex(background);

  if (!first || !second) {
    return null;
  }

  const [lighter, darker] = [relativeLuminance(first), relativeLuminance(second)].sort(
    (a, b) => b - a
  ) as [number, number];

  return (lighter + 0.05) / (darker + 0.05);
}

/** Elige texto negro o blanco para un fondo hex según el contraste WCAG. */
export function getContrastTextColor(hex: string): '#111827' | '#ffffff' {
  const channels = parseHex(hex);

  if (!channels) {
    return '#111827';
  }

  const luminance = relativeLuminance(channels);
  const contrastWithWhite = 1.05 / (luminance + 0.05);
  const contrastWithBlack = (luminance + 0.05) / 0.05;

  return contrastWithWhite >= contrastWithBlack ? '#ffffff' : '#111827';
}
