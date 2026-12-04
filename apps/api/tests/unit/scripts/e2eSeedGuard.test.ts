import { assertE2eSeedAllowed } from '../../../scripts/lib/e2eSeedGuard';

/**
 * Guarda del fixture de administrador E2E: el script crea o reinicia un
 * administrador verificado y nunca debe actuar sobre una base que no sea de
 * pruebas ni en producción.
 */
describe('assertE2eSeedAllowed', () => {
  const testUrl = 'postgresql://usuario:clave@localhost:5434/agroconnect_test?schema=public';

  it('permite una base terminada en _test fuera de producción', () => {
    expect(() => assertE2eSeedAllowed(testUrl, 'test')).not.toThrow();
    expect(() => assertE2eSeedAllowed(testUrl, 'development')).not.toThrow();
    expect(() => assertE2eSeedAllowed(testUrl, undefined)).not.toThrow();
  });

  it('aborta siempre con NODE_ENV=production, aunque la base termine en _test', () => {
    expect(() => assertE2eSeedAllowed(testUrl, 'production')).toThrow(/production/);
  });

  it.each([
    ['postgresql://u:p@localhost:5434/agroconnect_dev', 'agroconnect_dev'],
    ['postgresql://u:p@db.example.com:5432/postgres', 'postgres'],
    ['postgresql://u:p@localhost:5434/agroconnect_test_verify', 'agroconnect_test_verify'],
    ['postgresql://u:p@localhost:5434/', ''],
  ])('aborta si la base no termina en _test (%s)', (url, database) => {
    expect(() => assertE2eSeedAllowed(url, 'test')).toThrow(new RegExp(`recibida: "${database}"`));
  });

  it('no filtra credenciales en el mensaje de error', () => {
    let message = '';
    try {
      assertE2eSeedAllowed('postgresql://usuario:clave-secreta@host:5432/otra', 'test');
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).not.toContain('clave-secreta');
    expect(message).not.toContain('usuario');
  });

  it('falla de forma cerrada ante una URL inválida', () => {
    expect(() => assertE2eSeedAllowed('esto no es una url', 'test')).toThrow();
  });
});
