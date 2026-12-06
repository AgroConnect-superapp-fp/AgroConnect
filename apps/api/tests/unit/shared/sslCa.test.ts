import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readCaCertificate } from '../../../src/shared/config/sslCa';

const CERTIFICADO_DE_PRUEBA =
  '-----BEGIN CERTIFICATE-----\nMIIBcontenidoDePrueba\n-----END CERTIFICATE-----\n';

describe('readCaCertificate (B14)', () => {
  let directorio: string;

  beforeAll(() => {
    directorio = mkdtempSync(path.join(os.tmpdir(), 'agroconnect-ca-'));
  });

  afterAll(() => {
    rmSync(directorio, { recursive: true, force: true });
  });

  it('devuelve el contenido de un certificado en formato PEM', () => {
    const archivo = path.join(directorio, 'ca-valida.crt');
    writeFileSync(archivo, CERTIFICADO_DE_PRUEBA);

    expect(readCaCertificate(archivo)).toBe(CERTIFICADO_DE_PRUEBA);
  });

  it('explica que el archivo no existe y nombra la ruta', () => {
    const archivo = path.join(directorio, 'no-existe.crt');

    expect(() => readCaCertificate(archivo)).toThrow(`el archivo "${archivo}" no existe`);
  });

  it('rechaza un directorio', () => {
    const carpeta = path.join(directorio, 'carpeta');
    mkdirSync(carpeta);

    expect(() => readCaCertificate(carpeta)).toThrow(/es un directorio/);
  });

  it('rechaza un archivo sin permiso de lectura', () => {
    if (process.getuid?.() === 0) {
      return; // root lee cualquier archivo: no se puede reproducir el caso
    }
    const archivo = path.join(directorio, 'sin-permiso.crt');
    writeFileSync(archivo, CERTIFICADO_DE_PRUEBA);
    chmodSync(archivo, 0o000);

    expect(() => readCaCertificate(archivo)).toThrow(/no hay permiso para leer/);
  });

  it('rechaza un archivo que no es un certificado SIN revelar su contenido', () => {
    const archivo = path.join(directorio, 'otra-cosa.crt');
    writeFileSync(archivo, 'CONTENIDO-SECRETO-QUE-NO-DEBE-SALIR\n');

    let mensaje = '';
    try {
      readCaCertificate(archivo);
    } catch (error) {
      mensaje = error instanceof Error ? error.message : '';
    }

    expect(mensaje).toMatch(/no contiene un certificado PEM/);
    expect(mensaje).not.toContain('CONTENIDO-SECRETO');
  });
});
