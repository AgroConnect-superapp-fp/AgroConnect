// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '../../auth/context/authContext';
import type { PublicUser, RoleName } from '../../auth/types';
import type { Property } from '../../types/property';
import { PropertyDetailModal } from './PropertyDetailModal';

// El selector de archivos real no importa aquí: dos botones conocidos fijan el orden
// de Tab dentro del diálogo (Cerrar modal, Subir primera, Subir última).
vi.mock('./ImageUpload', () => ({
  ImageUpload: () => (
    <div>
      <button type="button">Subir primera</button>
      <button type="button">Subir última</button>
    </div>
  ),
}));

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

function createAuth(rol: RoleName | null): AuthContextValue {
  return {
    status: rol ? 'authenticated' : 'anonymous',
    restored: false,
    isDemo: false,
    usuario: rol ? user(rol) : null,
    login: vi.fn(async () => undefined),
    register: vi.fn(async () => undefined),
    loginDemo: vi.fn(),
    logout: vi.fn(async () => undefined),
  };
}

/** Página con un botón que abre y cierra el detalle, como el catálogo real. */
function Page({ rol = 'productor' }: { rol?: RoleName | null }): React.ReactElement {
  const [open, setOpen] = useState(false);

  return (
    <AuthContext.Provider value={createAuth(rol)}>
      <div>
        <button type="button" onClick={() => setOpen(true)}>
          Abrir detalle
        </button>
      </div>
      {open && <PropertyDetailModal property={property} onClose={() => setOpen(false)} />}
    </AuthContext.Provider>
  );
}

function renderModal(rol: RoleName | null = 'productor', onClose = vi.fn()) {
  return render(
    <AuthContext.Provider value={createAuth(rol)}>
      <button type="button">Fondo</button>
      <PropertyDetailModal property={property} onClose={onClose} />
    </AuthContext.Provider>
  );
}

function button(name: string): HTMLElement {
  return screen.getByRole('button', { name });
}

/** Pulsa Tab sobre el documento; devuelve `true` si nadie canceló el movimiento del navegador. */
function pressTab(shiftKey = false): boolean {
  return fireEvent.keyDown(document, { key: 'Tab', shiftKey });
}

beforeEach(() => {
  document.body.style.overflow = '';
});

afterEach(() => {
  cleanup();
  document.body.style.overflow = '';
});

describe('PropertyDetailModal: foco al abrir y cerrar', () => {
  it('al abrir lleva el foco al título, que se enfoca por código y no con Tab', () => {
    render(<Page />);
    const opener = button('Abrir detalle');
    opener.focus();

    fireEvent.click(opener);

    const title = screen.getByRole('heading', { name: 'Finca La Esperanza' });
    expect(title).toHaveFocus();
    expect(title).toHaveAttribute('tabindex', '-1');
    expect(screen.getByRole('dialog')).toHaveAttribute(
      'aria-labelledby',
      title.getAttribute('id')
    );
  });

  it.each([
    ['el botón de cerrar', () => fireEvent.click(button('Cerrar modal'))],
    ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
  ])('al cerrar con %s devuelve el foco a quien lo abrió', (_how, close) => {
    render(<Page />);
    const opener = button('Abrir detalle');
    opener.focus();
    fireEvent.click(opener);
    expect(opener).not.toHaveFocus();

    close();

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('si quien lo abrió ya no está en la página, cierra sin error y sin mover el foco', () => {
    render(<Page />);
    const opener = button('Abrir detalle');
    opener.focus();
    fireEvent.click(opener);
    expect(opener).not.toHaveFocus();
    opener.remove();

    fireEvent.click(button('Cerrar modal'));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.body).toHaveFocus();
  });

  it('un cambio de onClose o de la propiedad no le quita el foco a quien lo tiene', () => {
    const { rerender } = renderModal();
    const last = button('Subir última');
    last.focus();

    // El padre vuelve a renderizar con funciones y datos nuevos, p. ej. al guardar fotos.
    rerender(
      <AuthContext.Provider value={createAuth('productor')}>
        <button type="button">Fondo</button>
        <PropertyDetailModal
          property={{ ...property, description: 'Otra descripción' }}
          onClose={vi.fn()}
        />
      </AuthContext.Provider>
    );

    expect(screen.getByText('Otra descripción')).toBeInTheDocument();
    expect(last).toHaveFocus();
  });
});

describe('PropertyDetailModal: desplazamiento de la página', () => {
  it.each(['', 'scroll'])(
    'lo bloquea mientras está abierto y restaura el valor previo (%j) al cerrar',
    (previous) => {
      document.body.style.overflow = previous;

      renderModal();
      expect(document.body.style.overflow).toBe('hidden');

      cleanup();
      expect(document.body.style.overflow).toBe(previous);
    }
  );
});

describe('PropertyDetailModal: Tab dentro del diálogo', () => {
  it('Tab en el último elemento vuelve al primero', () => {
    renderModal();
    button('Subir última').focus();

    expect(pressTab()).toBe(false);

    expect(button('Cerrar modal')).toHaveFocus();
  });

  it('Mayús+Tab en el primer elemento pasa al último', () => {
    renderModal();
    button('Cerrar modal').focus();

    expect(pressTab(true)).toBe(false);

    expect(button('Subir última')).toHaveFocus();
  });

  it('desde el título, Tab entra al primer elemento y Mayús+Tab al último', () => {
    renderModal();
    const title = screen.getByRole('heading', { name: 'Finca La Esperanza' });

    title.focus();
    expect(pressTab()).toBe(false);
    expect(button('Cerrar modal')).toHaveFocus();

    title.focus();
    expect(pressTab(true)).toBe(false);
    expect(button('Subir última')).toHaveFocus();
  });

  it('con el foco fuera del diálogo, Tab lo trae adentro', () => {
    renderModal();
    button('Fondo').focus();

    expect(pressTab()).toBe(false);
    expect(button('Cerrar modal')).toHaveFocus();

    button('Fondo').focus();
    expect(pressTab(true)).toBe(false);
    expect(button('Subir última')).toHaveFocus();
  });

  it('en los elementos intermedios no interviene: lo mueve el navegador', () => {
    renderModal();

    button('Cerrar modal').focus();
    expect(pressTab()).toBe(true);

    button('Subir primera').focus();
    expect(pressTab()).toBe(true);
    expect(pressTab(true)).toBe(true);

    button('Subir última').focus();
    expect(pressTab(true)).toBe(true);
  });

  it('con un solo elemento enfocable, Tab y Mayús+Tab se quedan en él', () => {
    renderModal(null);
    const close = button('Cerrar modal');
    close.focus();

    expect(pressTab()).toBe(false);
    expect(close).toHaveFocus();
    expect(pressTab(true)).toBe(false);
    expect(close).toHaveFocus();
  });

  it('ignora lo que no se puede enfocar: deshabilitados, ocultos y sin mostrar', () => {
    renderModal();
    const dialog = screen.getByRole('dialog');
    const disabled = document.createElement('button');
    disabled.disabled = true;
    const ariaHidden = document.createElement('div');
    ariaHidden.setAttribute('aria-hidden', 'true');
    ariaHidden.innerHTML = '<button type="button">Oculto</button>';
    const notDisplayed = document.createElement('button');
    notDisplayed.style.display = 'none';
    const invisible = document.createElement('button');
    invisible.style.visibility = 'hidden';
    dialog.append(disabled, ariaHidden, notDisplayed, invisible);
    button('Subir última').focus();

    expect(pressTab()).toBe(false);

    expect(button('Cerrar modal')).toHaveFocus();
  });

  it('ignora las teclas que no son Tab ni Escape', () => {
    const onClose = vi.fn();
    renderModal('productor', onClose);
    button('Subir última').focus();

    fireEvent.keyDown(document, { key: 'Enter' });

    expect(onClose).not.toHaveBeenCalled();
    expect(button('Subir última')).toHaveFocus();
  });
});
