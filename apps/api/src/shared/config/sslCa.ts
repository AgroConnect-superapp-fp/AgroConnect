import { readFileSync } from 'node:fs';

const CERTIFICATE_MARKER = '-----BEGIN CERTIFICATE-----';

/** Motivo legible del fallo de lectura; nunca incluye contenido del archivo. */
function describeReadFailure(filePath: string, error: unknown): string {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null;

  switch (code) {
    case 'ENOENT':
      return `el archivo "${filePath}" no existe`;
    case 'EACCES':
    case 'EPERM':
      return `no hay permiso para leer "${filePath}"`;
    case 'EISDIR':
      return `"${filePath}" es un directorio, no un archivo PEM`;
    default:
      return `no se pudo leer "${filePath}" (${typeof code === 'string' ? code : 'error desconocido'})`;
  }
}

/**
 * Lee el certificado de la CA (PEM) que firma el certificado de PostgreSQL.
 *
 * Valida que sea un PEM de certificado, para fallar al arrancar si la ruta
 * apunta a otro archivo. NUNCA incluye el contenido en los mensajes de error:
 * solo la ruta y el motivo.
 */
export function readCaCertificate(filePath: string): string {
  let content: string;
  try {
    content = readFileSync(filePath, 'utf8');
  } catch (error) {
    throw new Error(describeReadFailure(filePath, error));
  }

  if (!content.includes(CERTIFICATE_MARKER)) {
    throw new Error(`"${filePath}" no contiene un certificado PEM (falta "${CERTIFICATE_MARKER}")`);
  }
  return content;
}
