import { describe, expect, it } from 'vitest';
import fontsCss from './fonts.css?raw';
import indexCss from './index.css?raw';

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** Cada bloque `@font-face { ... }` de fonts.css, sin los comentarios. */
function fontFaces(): string[] {
  return stripComments(fontsCss).match(/@font-face\s*\{[^}]*\}/g) ?? [];
}

describe('tipografías autoalojadas (SPEC §3)', () => {
  it('declara Inter Variable y Merriweather 400 y 700', () => {
    const faces = fontFaces();

    expect(faces).toHaveLength(3);
    expect(faces.filter((face) => face.includes("'Inter Variable'"))).toHaveLength(1);
    expect(faces.find((face) => face.includes("'Inter Variable'"))).toContain(
      'font-weight: 100 900'
    );

    const merriweather = faces.filter((face) => face.includes("'Merriweather'"));
    expect(merriweather).toHaveLength(2);
    expect(merriweather.some((face) => /font-weight:\s*400;/.test(face))).toBe(true);
    expect(merriweather.some((face) => /font-weight:\s*700;/.test(face))).toBe(true);
  });

  it('usa font-display: swap para mostrar el texto sin esperar a la fuente', () => {
    for (const face of fontFaces()) {
      expect(face).toMatch(/font-display:\s*swap;/);
    }
  });

  it('solo carga el subconjunto latino en woff2 desde los paquetes de Fontsource', () => {
    const sources = fontFaces().flatMap((face) =>
      [...face.matchAll(/url\('([^']+)'\)/g)].map((match) => match[1] as string)
    );

    expect(sources).toHaveLength(3);
    for (const source of sources) {
      expect(source).toMatch(/^@fontsource(-variable)?\/(inter|merriweather)\/files\//);
      expect(source).toMatch(/-latin-[^/]*\.woff2$/);
      expect(source).not.toMatch(/latin-ext|cyrillic|greek|vietnamese/);
    }
    expect(stripComments(fontsCss)).not.toMatch(/\.woff['")]/);
  });

  it('el tema de Tailwind usa esas familias para font-sans y font-serif', () => {
    expect(indexCss).toMatch(/--font-sans:\s*'Inter Variable'/);
    expect(indexCss).toMatch(/--font-serif:\s*'Merriweather'/);
    expect(indexCss).toMatch(/body\s*\{[^}]*font-family:\s*var\(--font-sans\)/);
  });
});
