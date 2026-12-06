import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { E2E_ADMIN } from './fixtures';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

/** Las animaciones de entrada alteran la opacidad y falsean el contraste. */
async function freezeAnimations(page: Page): Promise<void> {
  await page.addStyleTag({
    content:
      '*, *::before, *::after { animation: none !important; transition: none !important; }',
  });
}

async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

/**
 * Gate de accesibilidad del marketplace (D9).
 *
 * Usa la sesión de demostración para que el resultado no dependa de la base
 * de datos. Cubre la página completa y el popup de una propiedad con las
 * reglas WCAG 2.1 A/AA.
 */
test('el marketplace y el detalle no tienen violaciones axe WCAG AA', async ({
  page,
}) => {
  test.setTimeout(180_000);

  // Error determinista de la API: la sesión de demostración no la consulta, así
  // que el catálogo ficticio sale igual. Fuera de la demo, un error de la API
  // muestra el estado de error con «Reintentar», nunca datos ficticios.
  await page.route('**/api/v1/products*', (route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      headers: {
        'access-control-allow-origin': 'http://localhost:5173',
        'access-control-allow-credentials': 'true',
      },
      body: JSON.stringify({
        success: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Fallo simulado para el gate de accesibilidad',
        },
      }),
    })
  );

  await page.goto('/');
  await page.getByRole('button', { name: /Explorar la demo/i }).click();
  await expect(page.getByRole('heading', { name: /Productores Destacados/ })).toBeVisible(
    { timeout: 30_000 }
  );
  // El aviso fijo de datos de demostración también entra en el análisis.
  await expect(page.getByText('Datos de demostración, no son reales.')).toBeVisible();

  // Las animaciones de entrada alteran la opacidad y falsean el contraste.
  await page.addStyleTag({
    content:
      '*, *::before, *::after { animation: none !important; transition: none !important; }',
  });

  const marketplace = await new AxeBuilder({ page })
    // El mapa Leaflet es un árbol DOM pesado de un tercero; el gate cubre la UI
    // propia (cabecera, KPIs, aviso, filtros y tarjetas).
    .exclude('.leaflet-container')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(marketplace.violations).toEqual([]);

  await page
    .getByRole('button', { name: /Ver Detalles y Fotos/i })
    .first()
    .click();
  await expect(page.getByRole('dialog')).toBeVisible();

  const dialog = await new AxeBuilder({ page })
    .include('[role="dialog"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(dialog.violations).toEqual([]);
});

/**
 * Gate de accesibilidad de las pantallas públicas de autenticación.
 *
 * No requiere credenciales ni base de datos: login y el primer paso del
 * registro son formularios estáticos.
 */
test('login y registro no tienen violaciones axe WCAG AA', async ({ page }) => {
  test.setTimeout(180_000);

  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Inicia sesión' })).toBeVisible();
  await page.addStyleTag({
    content:
      '*, *::before, *::after { animation: none !important; transition: none !important; }',
  });

  const login = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(login.violations).toEqual([]);

  await page.goto('/registro?rol=productor');
  await expect(page.getByRole('heading', { name: 'Crea tu cuenta' })).toBeVisible();
  await page.addStyleTag({
    content:
      '*, *::before, *::after { animation: none !important; transition: none !important; }',
  });

  const registro = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(registro.violations).toEqual([]);
});

/**
 * Gate de accesibilidad de moderación con la cuenta administradora del
 * fixture E2E. Requiere que `global-setup.ts` haya sembrado la base de test.
 */
test('moderación no tiene violaciones axe WCAG AA', async ({ page }) => {
  test.setTimeout(180_000);

  await page.goto('/login');
  await page.getByLabel('Correo electrónico').fill(E2E_ADMIN.email);
  await page.getByLabel('Contraseña').fill(E2E_ADMIN.password);
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
  await page.waitForURL(/\/panel/);

  await page.goto('/moderacion');
  await expect(
    page.getByRole('heading', { name: 'Moderación de publicaciones' })
  ).toBeVisible();

  await page.addStyleTag({
    content:
      '*, *::before, *::after { animation: none !important; transition: none !important; }',
  });

  const moderacion = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(moderacion.violations).toEqual([]);
});

/**
 * Gate de accesibilidad de las pantallas públicas sin datos del servidor:
 * portada, elección de rol, recuperación de contraseña, nueva contraseña (el
 * formulario no llama a la API hasta enviarse) y la página 404. Complementa a
 * /login y /registro, que cubre la prueba anterior.
 */
const PUBLIC_SCREENS = [
  { name: 'portada', path: '/', heading: 'Bienvenido a AgroConnect' },
  { name: 'elección de rol', path: '/roles', heading: '¿Cómo vas a usar AgroConnect?' },
  {
    name: 'recuperar contraseña',
    path: '/recuperar',
    heading: 'Recupera tu contraseña',
  },
  {
    name: 'nueva contraseña',
    path: '/reset?token=token-de-prueba',
    heading: 'Crea tu nueva contraseña',
  },
  {
    name: 'página no encontrada',
    path: '/esta-ruta-no-existe',
    heading: 'Esta página no existe',
  },
];

for (const screen of PUBLIC_SCREENS) {
  test(`${screen.name} no tiene violaciones axe WCAG AA`, async ({ page }) => {
    await page.goto(screen.path);
    await expect(page.getByRole('heading', { name: screen.heading })).toBeVisible();
    await freezeAnimations(page);

    await expectNoAxeViolations(page);
  });
}

/**
 * Estado de error del marketplace: con la API caída y fuera de la sesión de
 * demostración se muestra el error con «Reintentar», nunca datos ficticios.
 */
test('el estado de error del marketplace no tiene violaciones axe WCAG AA', async ({
  page,
}) => {
  await page.route('**/api/v1/products*', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      headers: {
        'access-control-allow-origin': 'http://localhost:5173',
        'access-control-allow-credentials': 'true',
      },
      body: JSON.stringify({
        success: false,
        error: { code: 'SERVICE_UNAVAILABLE', message: 'Servicio no disponible' },
      }),
    })
  );

  await page.goto('/marketplace');
  await expect(page.getByRole('alert')).toContainText('No pudimos cargar el catálogo');
  await expect(page.getByRole('button', { name: 'Reintentar' })).toBeVisible();
  await freezeAnimations(page);

  await expectNoAxeViolations(page);
});
