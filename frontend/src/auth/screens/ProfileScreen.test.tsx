// @vitest-environment jsdom
import type { ProfileSnapshot } from '@agroconnect/contracts';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from '../context/authContext';
import { createAuthenticatedValue, createUser } from '../../test/authFixtures';
import { getMyProfile, updateMyProfile } from '../../services/profileApi';
import { ProfileScreen } from './ProfileScreen';

vi.mock('../../services/profileApi', () => ({
  getMyProfile: vi.fn(),
  updateMyProfile: vi.fn(),
}));

const mockedGetMyProfile = vi.mocked(getMyProfile);
const mockedUpdateMyProfile = vi.mocked(updateMyProfile);

const producerProfile: ProfileSnapshot = {
  usuario: createUser('productor'),
  productor: { nombre: 'El Mirador', municipio: 'Salento', vereda: 'Boquía' },
};

function renderProfile(): void {
  render(
    <AuthContext.Provider value={createAuthenticatedValue('productor')}>
      <ProfileScreen onBack={vi.fn()} />
    </AuthContext.Provider>
  );
}

describe('ProfileScreen: coordenadas del productor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedGetMyProfile.mockResolvedValue(producerProfile);
    mockedUpdateMyProfile.mockResolvedValue(producerProfile);
  });

  afterEach(() => {
    cleanup();
  });

  // jsdom no implementa `validity.stepMismatch` (siempre es `false`), así que
  // el rechazo nativo de decimales solo se reproduce en un navegador real (lo
  // cubre el paso de coordenadas del perfil en e2e/auth.spec.ts). Aquí se fija
  // el contrato que lo evita: sin `step="any"` el paso por defecto es 1 y
  // "4.6371" se considera inválido.
  it.each(['profile-productor-latitud', 'profile-productor-longitud'])(
    '%s admite decimales: step="any" e inputMode="decimal"',
    async (testId) => {
      renderProfile();

      const input = await screen.findByTestId(testId);

      expect(input).toHaveAttribute('type', 'number');
      expect(input).toHaveAttribute('step', 'any');
      expect(input).toHaveAttribute('inputmode', 'decimal');
    }
  );

  it('envía las coordenadas decimales como números', async () => {
    renderProfile();

    fireEvent.change(await screen.findByTestId('profile-productor-latitud'), {
      target: { value: '4.6371' },
    });
    fireEvent.change(screen.getByTestId('profile-productor-longitud'), {
      target: { value: '-75.5703' },
    });
    fireEvent.click(screen.getByTestId('profile-save'));

    await waitFor(() => expect(mockedUpdateMyProfile).toHaveBeenCalledTimes(1));
    expect(mockedUpdateMyProfile).toHaveBeenCalledWith({
      productor: {
        nombre: 'El Mirador',
        municipio: 'Salento',
        vereda: 'Boquía',
        latitud: 4.6371,
        longitud: -75.5703,
      },
    });
    expect(await screen.findByTestId('profile-success')).toBeInTheDocument();
  });

  it('exige latitud y longitud juntas', async () => {
    renderProfile();

    fireEvent.change(await screen.findByTestId('profile-productor-latitud'), {
      target: { value: '4.6371' },
    });
    fireEvent.click(screen.getByTestId('profile-save'));

    expect(await screen.findByTestId('profile-error')).toHaveTextContent(
      'Ingresa latitud y longitud juntas'
    );
    expect(mockedUpdateMyProfile).not.toHaveBeenCalled();
  });
});
