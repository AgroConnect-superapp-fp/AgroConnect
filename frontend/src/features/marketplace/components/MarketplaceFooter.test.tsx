// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MarketplaceFooter } from './MarketplaceFooter';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('MarketplaceFooter', () => {
  it('sin variables de contacto no muestra ningún correo ni teléfono', () => {
    vi.stubEnv('VITE_CONTACT_EMAIL', undefined);
    vi.stubEnv('VITE_CONTACT_PHONE', undefined);

    const { container } = render(<MarketplaceFooter />);

    expect(container.querySelector('a[href^="mailto:"]')).toBeNull();
    expect(container.textContent).not.toMatch(/@/);
    expect(container.textContent).not.toMatch(/\+57\s?\d/);
    // La dirección institucional sigue visible.
    expect(screen.getByText(/Centro de Comercio y Turismo/)).toBeInTheDocument();
  });

  it('muestra el correo y el teléfono configurados por variables de Vite', () => {
    vi.stubEnv('VITE_CONTACT_EMAIL', 'contacto@agroconnect.test');
    vi.stubEnv('VITE_CONTACT_PHONE', '+57 300 000 00 00');

    render(<MarketplaceFooter />);

    expect(
      screen.getByRole('link', { name: 'contacto@agroconnect.test' })
    ).toHaveAttribute('href', 'mailto:contacto@agroconnect.test');
    expect(screen.getByText('+57 300 000 00 00')).toBeInTheDocument();
  });

  it('trata una variable en blanco como no configurada', () => {
    vi.stubEnv('VITE_CONTACT_EMAIL', '   ');
    vi.stubEnv('VITE_CONTACT_PHONE', '');

    const { container } = render(<MarketplaceFooter />);

    expect(container.querySelector('a[href^="mailto:"]')).toBeNull();
    expect(screen.queryByText('📞')).not.toBeInTheDocument();
  });

  it('no deja enlaces sin destino y conserva los créditos de las imágenes', () => {
    const { container } = render(<MarketplaceFooter />);

    const hrefs = Array.from(container.querySelectorAll('a')).map((anchor) =>
      anchor.getAttribute('href')
    );
    expect(hrefs).not.toContain('#');
    expect(hrefs).not.toContain('');
    expect(screen.getByRole('link', { name: 'Unsplash' })).toHaveAttribute(
      'href',
      'https://unsplash.com'
    );
    expect(screen.getByRole('link', { name: 'Wikimedia Commons' })).toHaveAttribute(
      'rel',
      'noopener noreferrer'
    );
  });
});
