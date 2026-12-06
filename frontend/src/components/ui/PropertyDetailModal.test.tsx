// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '../../auth/context/authContext';
import type { PublicUser, RoleName } from '../../auth/types';
import type { Property } from '../../types/property';
import { PropertyDetailModal } from './PropertyDetailModal';

const property: Property = {
  id: 'prop-1',
  name: 'Finca La Esperanza',
  owner: 'Carlos Martínez',
  description: 'Finca cafetera de montaña',
  department: 'Cundinamarca',
  municipality: 'La Mesa',
  crop: 'coffee',
  area: 50,
  productivity: 85,
  certification: 'organic',
  lat: 4.62,
  lng: -74.06,
  contact: '+57 300 000 00 00',
};

function user(rol: RoleName): PublicUser {
  return {
    id: 'usuario-1',
    nombre: 'Usuario de prueba',
    correo: 'prueba@example.com',
    rol,
    estado: 'ACTIVO',
    verificado: true,
    fechaRegistro: '2026-01-01T00:00:00.000Z',
  };
}

function createAuth(overrides: Partial<AuthContextValue> = {}): AuthContextValue {
  return {
    status: 'anonymous',
    restored: false,
    isDemo: false,
    usuario: null,
    login: vi.fn(async () => undefined),
    register: vi.fn(async () => undefined),
    loginDemo: vi.fn(),
    logout: vi.fn(async () => undefined),
    ...overrides,
  };
}

function renderModal(auth: AuthContextValue, onClose = vi.fn()): void {
  render(
    <AuthContext.Provider value={auth}>
      <PropertyDetailModal property={property} onClose={onClose} />
    </AuthContext.Provider>
  );
}

afterEach(cleanup);

describe('PropertyDetailModal: subida de fotos', () => {
  it('no ofrece subir fotos a un visitante sin sesión', () => {
    renderModal(createAuth());

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByText(/Subir Nuevas Fotos/)).not.toBeInTheDocument();
    expect(screen.queryByText('Seleccionar imágenes')).not.toBeInTheDocument();
  });

  it.each<RoleName>(['comprador_b2c', 'comprador_b2b', 'transportista'])(
    'no la ofrece al rol %s: el API exige productor o administrador',
    (rol) => {
      renderModal(createAuth({ status: 'authenticated', usuario: user(rol) }));

      expect(screen.queryByText(/Subir Nuevas Fotos/)).not.toBeInTheDocument();
    }
  );

  it('no la ofrece en la sesión de demostración', () => {
    renderModal(
      createAuth({
        status: 'authenticated',
        isDemo: true,
        usuario: user('comprador_b2c'),
      })
    );

    expect(screen.queryByText(/Subir Nuevas Fotos/)).not.toBeInTheDocument();
  });

  it.each<RoleName>(['productor', 'administrador'])('la ofrece al rol %s', (rol) => {
    renderModal(createAuth({ status: 'authenticated', usuario: user(rol) }));

    expect(
      screen.getByRole('heading', { name: /Subir Nuevas Fotos/ })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Seleccionar imágenes' })
    ).toBeInTheDocument();
  });

  it('no muestra notas técnicas de desarrollo al público', () => {
    renderModal(createAuth());

    expect(screen.queryByText(/PATCH/)).not.toBeInTheDocument();
    expect(screen.queryByText(/PostgreSQL/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Persistencia/)).not.toBeInTheDocument();
  });

  it('sigue mostrando el detalle de la propiedad a todos', () => {
    renderModal(createAuth());

    expect(
      screen.getByRole('heading', { name: 'Finca La Esperanza' })
    ).toBeInTheDocument();
    expect(screen.getByText(/Carlos Martínez/)).toBeInTheDocument();
    expect(screen.getByText(/50 hectáreas/)).toBeInTheDocument();
  });
});

describe('PropertyDetailModal: cierre', () => {
  it('el botón de cierre mide 48×48 px (SPEC §3), no 32', () => {
    renderModal(createAuth());

    const close = screen.getByRole('button', { name: 'Cerrar modal' });

    expect(close.className).toContain('w-12');
    expect(close.className).toContain('h-12');
    expect(close.className).not.toMatch(/\b(w|h)-8\b/);
  });

  it('se cierra con el botón y con Escape', () => {
    const onClose = vi.fn();
    renderModal(createAuth(), onClose);

    fireEvent.click(screen.getByRole('button', { name: 'Cerrar modal' }));
    fireEvent.keyDown(document, { key: 'Escape' });

    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
