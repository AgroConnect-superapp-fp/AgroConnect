// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Property } from '../../types/property';

const closePopup = vi.hoisted(() => vi.fn());
vi.mock('react-leaflet', () => ({ useMap: () => ({ closePopup }) }));

import { PropertyPopup } from './PropertyPopup';

const property: Property = {
  id: 'prop-1',
  name: 'Finca La Esperanza',
  owner: 'Carlos Martínez',
  department: 'Cundinamarca',
  municipality: 'La Mesa',
  crop: 'coffee',
  area: 50,
  productivity: 85,
  certification: 'organic',
  lat: 4.6249,
  lng: -74.0679,
};

beforeEach(() => {
  closePopup.mockClear();
});

afterEach(cleanup);

describe.each(['marker', 'polygon'] as const)('PropertyPopup (%s)', (variant) => {
  it('el cierre tiene una zona táctil de 48×48 px (SPEC §3)', () => {
    render(<PropertyPopup property={property} variant={variant} />);

    const button = screen.getByRole('button', { name: 'Cerrar popup' });
    const style = getComputedStyle(button);

    expect(style.width).toBe('48px');
    expect(style.height).toBe('48px');
  });

  it('cierra el popup con el botón y con Escape', () => {
    render(<PropertyPopup property={property} variant={variant} />);

    fireEvent.click(screen.getByRole('button', { name: 'Cerrar popup' }));
    fireEvent.keyDown(document, { key: 'Escape' });

    expect(closePopup).toHaveBeenCalledTimes(2);
  });
});

describe('PropertyPopup', () => {
  it('muestra los datos de la propiedad', () => {
    render(<PropertyPopup property={property} />);

    expect(
      screen.getByRole('region', { name: /Finca La Esperanza/ })
    ).toBeInTheDocument();
    expect(screen.getByText('Carlos Martínez')).toBeInTheDocument();
    expect(screen.getByText('85%')).toBeInTheDocument();
  });
});
