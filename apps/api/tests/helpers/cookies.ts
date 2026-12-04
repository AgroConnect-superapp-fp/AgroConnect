import type { Response } from 'supertest';

/**
 * Utilidades para leer las cookies que emite la API en una respuesta de
 * supertest. No dependen de la aplicación: sirven tanto a las e2e como a las
 * pruebas unitarias de las cookies de sesión.
 */

/** Líneas `Set-Cookie` de una respuesta (vacío si no emitió ninguna). */
export function setCookieHeaders(response: Response): string[] {
  const header: unknown = response.headers['set-cookie'];
  return Array.isArray(header)
    ? header.filter((line): line is string => typeof line === 'string')
    : [];
}

/** Línea `Set-Cookie` completa de la cookie `name`, o `undefined` si no se emitió. */
export function findSetCookie(response: Response, name: string): string | undefined {
  return setCookieHeaders(response).find((line) => line.startsWith(`${name}=`));
}

/** Atributos de una línea `Set-Cookie` (todo lo que sigue a `nombre=valor`). */
export function cookieAttributes(cookieLine: string): string[] {
  return cookieLine.split('; ').slice(1);
}

/** Valor de la cookie `name` emitida por la respuesta; falla si no se emitió. */
export function cookieValue(response: Response, name: string): string {
  const line = findSetCookie(response, name);
  if (line === undefined) {
    throw new Error(`La respuesta no emitió la cookie ${name}`);
  }

  const value = line.slice(name.length + 1).split(';', 1)[0];
  if (!value) {
    throw new Error(`La cookie ${name} se emitió vacía`);
  }
  return value;
}
