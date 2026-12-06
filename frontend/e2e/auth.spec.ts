import { test, expect, type Page } from '@playwright/test';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const BACKEND_URL = process.env.BACKEND_URL ?? 'http://localhost:4100';
const MAIL_DIR = process.env.MAIL_DIR ?? '/tmp/agroconnect-mails';

async function readVerificationToken(correo: string): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      const files = (await readdir(MAIL_DIR))
        .filter((file) => file.endsWith('-email-verification.txt'))
        .sort()
        .reverse();
      for (const file of files) {
        const content = await readFile(join(MAIL_DIR, file), 'utf8');
        if (content.includes(`Para: ${correo}`)) {
          const match = /verifyToken=([a-f0-9]+)/.exec(content);
          if (match?.[1]) return match[1];
        }
      }
    } catch {
      // El correo puede tardar unos milisegundos en escribirse.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`No se encontró el correo de verificación para ${correo}`);
}

function uniqueEmail(prefix = 'e2e'): string {
  const stamp = `${Date.now()}.${Math.floor(Math.random() * 10_000)}`;
  return `${prefix}.${stamp}@example.com`;
}

interface ProducerData {
  nombre: string;
  documento: string;
  correo: string;
  celular: string;
  password: string;
}

function uniqueProducer(overrides: Partial<ProducerData> = {}): ProducerData {
  const suffix = `${Date.now()}`.slice(-8);
  return {
    nombre: 'María Fernanda López',
    documento: `1${suffix}`.slice(0, 10),
    correo: uniqueEmail(),
    celular: `3${suffix.padStart(9, '0')}`.slice(0, 10),
    password: 'Agro2026*',
    ...overrides,
  };
}

async function openRegistration(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Crear cuenta' }).click();
  await expect(page.getByTestId('role-card-productor')).toBeVisible();
}

async function fillProducerRegistration(page: Page, data: ProducerData): Promise<void> {
  await page.getByTestId('role-card-productor').click();

  await page.getByTestId('register-nombre').fill(data.nombre);
  await page.getByTestId('register-documento').fill(data.documento);
  await page.getByTestId('register-correo').fill(data.correo);
  await page.getByTestId('register-celular').fill(data.celular);
  await page.getByTestId('register-next-1').click();

  await page.getByTestId('register-finca-nombre').fill('El Mirador');
  await page.getByTestId('register-finca-municipio').fill('Salento');
  await page.getByTestId('register-finca-vereda').fill('Boquía');
  await page.getByTestId('register-next-2').click();

  await page.getByTestId('register-password').fill(data.password);
  await page.getByTestId('register-confirmar').fill(data.password);
  await page.getByTestId('register-acepta').check();
  await page.getByTestId('register-submit').click();
}

test.describe('Registro y autenticación de usuarios', () => {
  test('un productor se registra, verifica el correo, inicia sesión y accede a su panel', async ({
    page,
    request,
  }) => {
    const producer = uniqueProducer();

    await openRegistration(page);
    await fillProducerRegistration(page, producer);

    await expect(page.getByTestId('register-success')).toBeVisible();
    await expect(page.getByText('Revisa tu correo')).toBeVisible();

    const token = await readVerificationToken(producer.correo);
    const verified = await request.post(`${BACKEND_URL}/api/v1/auth/verify-email`, {
      data: { token },
    });
    expect(verified.status()).toBe(200);

    await page.getByTestId('register-go-login').click();
    await page.getByTestId('login-correo').fill(producer.correo);
    await page.getByTestId('login-password').fill(producer.password);
    await page.getByRole('button', { name: 'Iniciar sesión' }).last().click();

    await expect(page.getByTestId('dashboard-bienvenida')).toBeVisible();
    await expect(page.getByTestId('dashboard-usuario')).toHaveText(producer.nombre);
    await expect(page.getByTestId('dashboard-publish')).toBeVisible();

    await page.getByTestId('dashboard-profile').click();
    await expect(page.getByTestId('profile-productor-nombre')).toHaveValue('El Mirador');
    await page.getByTestId('profile-productor-nombre').fill('El Mirador Renovado');
    // Coordenadas con decimales: sin `step="any"` la validación nativa del
    // navegador bloquea el envío del formulario (hallazgo C1).
    await page.getByTestId('profile-productor-latitud').fill('4.6371');
    await page.getByTestId('profile-productor-longitud').fill('-75.5703');
    await page.getByTestId('profile-save').click();
    await expect(page.getByTestId('profile-success')).toHaveText(
      'Perfil actualizado correctamente.'
    );
    await page.getByRole('button', { name: '← Volver al panel' }).click();
    await expect(page.getByTestId('dashboard-bienvenida')).toBeVisible();

    await page.getByTestId('dashboard-logout').click();
    await expect(page.getByRole('button', { name: 'Crear cuenta' })).toBeVisible();
  });

  test('el correo duplicado se rechaza con el mensaje del sistema', async ({ page }) => {
    const producer = uniqueProducer();

    await openRegistration(page);
    await fillProducerRegistration(page, producer);
    await expect(page.getByTestId('register-success')).toBeVisible();
    await page.getByTestId('register-go-login').click();
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await expect(page.getByTestId('role-card-productor')).toBeVisible();
    await fillProducerRegistration(page, {
      ...producer,
      documento: `${producer.documento.slice(0, 8)}99`,
      celular: '3109998877',
    });

    await expect(page.getByText('El correo ya se encuentra registrado')).toBeVisible();
    await expect(page.getByTestId('register-nombre')).toBeVisible();
  });

  test('el inicio de sesión con credenciales inválidas muestra un mensaje genérico', async ({
    page,
    request,
  }) => {
    const producer = uniqueProducer();
    const response = await request.post(`${BACKEND_URL}/api/v1/auth/register`, {
      data: {
        nombre: producer.nombre,
        documento: producer.documento,
        correo: producer.correo,
        celular: producer.celular,
        password: producer.password,
        rol: 'comprador_b2c',
        aceptaTratamientoDatos: true,
      },
    });
    expect(response.status()).toBe(201);

    await page.goto('/');
    await page.getByRole('button', { name: 'Iniciar sesión' }).click();
    await page.getByTestId('login-correo').fill(producer.correo);
    await page.getByTestId('login-password').fill('ClaveEquivocada123');
    await page.getByRole('button', { name: 'Iniciar sesión' }).last().click();

    await expect(page.getByTestId('login-error')).toHaveText(
      'Correo o contraseña incorrectos'
    );
    await expect(page).not.toHaveURL(/dashboard/);
  });

  test('la validación del formulario señala los campos por corregir', async ({
    page,
  }) => {
    await openRegistration(page);
    await page.getByTestId('role-card-productor').click();

    await page.getByTestId('register-documento').fill('12');
    await page.getByTestId('register-correo').fill('correo-invalido');
    await page.getByTestId('register-next-1').click();

    await expect(
      page.getByText('El nombre completo debe tener al menos 3 caracteres')
    ).toBeVisible();
    await expect(
      page.getByText('El documento debe contener solo dígitos entre 6 y 12 caracteres')
    ).toBeVisible();
    await expect(page.getByText('El correo no tiene un formato válido')).toBeVisible();
    await expect(page.getByTestId('register-finca-nombre')).toHaveCount(0);
  });

  test('la recuperación de contraseña muestra un mensaje genérico tras solicitar el enlace', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Iniciar sesión' }).click();
    await page.getByRole('button', { name: '¿Olvidaste tu contraseña?' }).click();

    await page.getByTestId('forgot-correo').fill('maria.lopez@example.com');
    await page.getByRole('button', { name: 'Enviar enlace de recuperación' }).click();

    await expect(page.getByTestId('forgot-success')).toBeVisible();
    await expect(page.getByTestId('forgot-success')).toContainText(
      'Si el correo está registrado'
    );
  });

  test('un enlace de recuperación inválido muestra el error y ofrece solicitar uno nuevo', async ({
    page,
  }) => {
    await page.goto('/?resetToken=token-invalido');
    await page.getByTestId('reset-password').fill('NuevaClave2026');
    await page.getByTestId('reset-confirmar').fill('NuevaClave2026');
    await page.getByRole('button', { name: 'Actualizar contraseña' }).click();

    await expect(page.getByTestId('reset-error')).toContainText(
      'El enlace de recuperación es inválido o expiró'
    );

    await page.getByRole('button', { name: 'Solicitar un enlace nuevo' }).click();
    await expect(page.getByTestId('forgot-correo')).toBeVisible();
  });

  test('un transportista registra su vehículo y cobertura', async ({ page }) => {
    const producer = uniqueProducer({ nombre: 'Transportes del Eje' });
    const plate = `TRA${producer.documento.slice(-3)}`;

    await page.goto('/');
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await page.getByTestId('role-card-transportista').click();

    await page.getByTestId('register-nombre').fill(producer.nombre);
    await page.getByTestId('register-documento').fill(producer.documento);
    await page.getByTestId('register-correo').fill(producer.correo);
    await page.getByTestId('register-celular').fill(producer.celular);
    await page.getByTestId('register-next-1').click();

    await page.getByTestId('register-transportista-placa').fill(plate);
    await page.getByTestId('register-transportista-capacidad').fill('3500');
    await page.getByTestId('register-transportista-cobertura').fill('Armenia, Salento');
    await page.getByTestId('register-transportista-soat').fill('2027-12-31');
    await page.getByTestId('register-transportista-licencia').fill('2027-12-31');
    await page.getByTestId('register-next-2').click();

    await page.getByTestId('register-password').fill(producer.password);
    await page.getByTestId('register-confirmar').fill(producer.password);
    await page.getByTestId('register-acepta').check();
    await page.getByTestId('register-submit').click();

    await expect(page.getByTestId('register-success')).toBeVisible();
  });

  test('una empresa registra su tipo y ubicación', async ({ page }) => {
    const producer = uniqueProducer({ nombre: 'Compras del Quindío' });

    await page.goto('/');
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await page.getByTestId('role-card-comprador_b2b').click();

    await page.getByTestId('register-nombre').fill(producer.nombre);
    await page.getByTestId('register-documento').fill(producer.documento);
    await page.getByTestId('register-correo').fill(producer.correo);
    await page.getByTestId('register-celular').fill(producer.celular);
    await page.getByTestId('register-next-1').click();

    await page.getByTestId('register-empresa-razon').fill('Frutas del Quindío S.A.S.');
    await page.getByTestId('register-empresa-nit').fill(producer.documento);
    await page.getByTestId('register-empresa-tipo').selectOption('distribuidor');
    await page.getByTestId('register-empresa-departamento').fill('Quindío');
    await page.getByTestId('register-empresa-municipio').fill('Armenia');
    await page.getByTestId('register-next-2').click();

    await page.getByTestId('register-password').fill(producer.password);
    await page.getByTestId('register-confirmar').fill(producer.password);
    await page.getByTestId('register-acepta').check();
    await page.getByTestId('register-submit').click();

    await expect(page.getByTestId('register-success')).toBeVisible();
  });

  test('un enlace de verificación inválido muestra el error y permite reenviar', async ({
    page,
  }) => {
    await page.goto('/?verifyToken=token-invalido');
    await page.getByRole('button', { name: 'Confirmar verificación' }).click();

    await expect(page.getByTestId('verify-error')).toContainText(
      'El enlace de verificación es inválido o expiró'
    );

    await page.getByTestId('verify-correo').fill('maria.lopez@example.com');
    await page.getByRole('button', { name: 'Reenviar enlace de verificación' }).click();

    await expect(page.getByTestId('verify-resent')).toBeVisible();
  });
});
