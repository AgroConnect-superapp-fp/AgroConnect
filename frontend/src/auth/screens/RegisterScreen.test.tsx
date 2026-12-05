// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../services/apiClient';
import { createAuthValue } from '../../test/authFixtures';
import { AuthContext, type AuthContextValue } from '../context/authContext';
import type { RoleName } from '../types';
import { RegisterScreen } from './RegisterScreen';

const onBack = vi.fn();
const onGoToLogin = vi.fn();

function renderRegister(role: RoleName, register: AuthContextValue['register']): void {
  render(
    <AuthContext.Provider value={createAuthValue({ register })}>
      <RegisterScreen role={role} onBack={onBack} onGoToLogin={onGoToLogin} />
    </AuthContext.Provider>
  );
}

function type(testId: string, value: string): void {
  fireEvent.change(screen.getByTestId(testId), { target: { value } });
}

function fillPersonalStep(): void {
  type('register-nombre', 'María Fernanda López');
  type('register-documento', '1098765432');
  type('register-correo', 'maria.lopez@example.com');
  type('register-celular', '3105557788');
  fireEvent.click(screen.getByTestId('register-next-1'));
}

function fillCompanyStep(): void {
  type('register-empresa-razon', 'Frutas del Quindío S.A.S.');
  type('register-empresa-nit', '901234567-8');
  type('register-empresa-tipo', 'distribuidor');
  type('register-empresa-departamento', 'Quindío');
  type('register-empresa-municipio', 'Armenia');
  fireEvent.click(screen.getByTestId('register-next-2'));
}

function fillTransporterStep(): void {
  type('register-transportista-placa', 'ABC123');
  type('register-transportista-capacidad', '3500');
  type('register-transportista-cobertura', 'Armenia, Salento');
  type('register-transportista-soat', '2027-12-31');
  type('register-transportista-licencia', '2027-12-31');
  fireEvent.click(screen.getByTestId('register-next-2'));
}

function submitCredentials(): void {
  type('register-password', 'Agro2026*');
  type('register-confirmar', 'Agro2026*');
  fireEvent.click(screen.getByTestId('register-acepta'));
  fireEvent.click(screen.getByTestId('register-submit'));
}

describe('RegisterScreen: errores del API', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('NIT_ALREADY_EXISTS devuelve al paso de la empresa y marca el NIT', async () => {
    const register = vi
      .fn()
      .mockRejectedValue(
        new ApiError(409, 'NIT_ALREADY_EXISTS', 'El NIT ya se encuentra registrado')
      );
    renderRegister('comprador_b2b', register);
    fillPersonalStep();
    fillCompanyStep();

    submitCredentials();

    // Vuelve al paso 2: el campo con el error está a la vista.
    const nit = await screen.findByTestId('register-empresa-nit');
    expect(nit).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('El NIT ya se encuentra registrado')).toBeInTheDocument();
    expect(screen.getByText(/Paso 2 de 3/)).toBeInTheDocument();
    expect(screen.queryByTestId('register-error')).toBeNull();
    expect(register).toHaveBeenCalledTimes(1);
  });

  it('la placa repetida devuelve al paso del vehículo y marca la placa', async () => {
    const register = vi
      .fn()
      .mockRejectedValue(new ApiError(409, 'CONFLICT', 'La placa ya está registrada'));
    renderRegister('transportista', register);
    fillPersonalStep();
    fillTransporterStep();

    submitCredentials();

    const placa = await screen.findByTestId('register-transportista-placa');
    expect(placa).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('La placa ya está registrada')).toBeInTheDocument();
  });

  it('un correo repetido devuelve al primer paso', async () => {
    const register = vi
      .fn()
      .mockRejectedValue(
        new ApiError(409, 'EMAIL_ALREADY_EXISTS', 'El correo ya se encuentra registrado')
      );
    renderRegister('comprador_b2c', register);
    fillPersonalStep();
    fireEvent.click(screen.getByTestId('register-next-2'));

    submitCredentials();

    expect(await screen.findByTestId('register-correo')).toHaveAttribute(
      'aria-invalid',
      'true'
    );
    expect(screen.getByText('El correo ya se encuentra registrado')).toBeInTheDocument();
  });

  it('un error de validación del servidor lleva al primer paso con campos marcados', async () => {
    const register = vi
      .fn()
      .mockRejectedValue(
        new ApiError(422, 'VALIDATION_ERROR', 'Datos incompletos o inválidos', [
          'empresa.nit: El NIT del servidor no es válido',
        ])
      );
    renderRegister('comprador_b2b', register);
    fillPersonalStep();
    fillCompanyStep();

    submitCredentials();

    expect(
      await screen.findByText('El NIT del servidor no es válido')
    ).toBeInTheDocument();
    expect(screen.getByTestId('register-error')).toHaveTextContent(
      'Revisa los campos marcados e intenta de nuevo.'
    );
    expect(screen.getByTestId('register-empresa-nit')).toBeInTheDocument();
  });

  it('ROLE_NOT_ALLOWED se explica en el último paso sin cambiar de paso', async () => {
    const register = vi
      .fn()
      .mockRejectedValue(
        new ApiError(403, 'ROLE_NOT_ALLOWED', 'El rol "x" no es válido')
      );
    renderRegister('comprador_b2c', register);
    fillPersonalStep();
    fireEvent.click(screen.getByTestId('register-next-2'));

    submitCredentials();

    expect(await screen.findByTestId('register-error')).toHaveTextContent(
      'Cambiar de perfil'
    );
    expect(screen.getByTestId('register-submit')).toBeInTheDocument();
  });

  it('un error de red muestra el mensaje del cliente y permite reintentar', async () => {
    const register = vi
      .fn()
      .mockRejectedValue(
        new ApiError(0, 'NETWORK_ERROR', 'No fue posible conectar con el servidor.')
      );
    renderRegister('comprador_b2c', register);
    fillPersonalStep();
    fireEvent.click(screen.getByTestId('register-next-2'));

    submitCredentials();

    expect(await screen.findByTestId('register-error')).toHaveTextContent(
      'No fue posible conectar con el servidor.'
    );
    await waitFor(() => expect(screen.getByTestId('register-submit')).toBeEnabled());
  });

  it('un registro exitoso muestra la confirmación de revisar el correo', async () => {
    const register = vi.fn().mockResolvedValue(undefined);
    renderRegister('comprador_b2c', register);
    fillPersonalStep();
    fireEvent.click(screen.getByTestId('register-next-2'));

    submitCredentials();

    expect(await screen.findByTestId('register-success')).toHaveTextContent(
      'maria.lopez@example.com'
    );
  });
});
