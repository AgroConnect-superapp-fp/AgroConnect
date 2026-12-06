// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppStatus } from './AppStatus';
import { ConnectionNotice } from './ConnectionNotice';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ConnectionNotice', () => {
  it('con conexión no muestra nada, pero deja lista la región de estado', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);

    render(<ConnectionNotice />);

    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    expect(screen.queryByText('Sin conexión')).not.toBeInTheDocument();
  });

  it('muestra «Sin conexión» al perder la red y lo quita al recuperarla', () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    render(<ConnectionNotice />);

    onLine.mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getByRole('status')).toHaveTextContent('Sin conexión');

    onLine.mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.queryByText('Sin conexión')).not.toBeInTheDocument();
  });

  it('AppStatus lo incluye entre los avisos globales', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

    render(<AppStatus />);

    expect(screen.getByTestId('connection-notice')).toHaveTextContent('Sin conexión');
  });
});
