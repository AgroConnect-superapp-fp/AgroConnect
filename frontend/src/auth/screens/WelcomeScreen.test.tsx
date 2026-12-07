// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WelcomeScreen } from './WelcomeScreen';

afterEach(cleanup);

function renderWelcome(props: Partial<React.ComponentProps<typeof WelcomeScreen>> = {}) {
  const handlers = {
    onCreateAccount: vi.fn(),
    onLogin: vi.fn(),
    onDemo: vi.fn(),
  };
  render(<WelcomeScreen {...handlers} {...props} />);
  return handlers;
}

describe('WelcomeScreen', () => {
  it('presenta las tres acciones y las ejecuta', () => {
    const { onCreateAccount, onLogin, onDemo } = renderWelcome();

    fireEvent.click(screen.getByRole('button', { name: 'Crear cuenta' }));
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }));
    fireEvent.click(screen.getByRole('button', { name: /Explorar la demo/ }));

    expect(onCreateAccount).toHaveBeenCalledTimes(1);
    expect(onLogin).toHaveBeenCalledTimes(1);
    expect(onDemo).toHaveBeenCalledTimes(1);
  });

  it('no muestra texto de desarrollo al público', () => {
    renderWelcome();

    expect(screen.queryByText(/backend local/i)).not.toBeInTheDocument();
    expect(
      screen.getByText('Recorre el mercado con datos de ejemplo, sin crear una cuenta.')
    ).toBeInTheDocument();
  });

  it('oculta la demo cuando ya hay una sesión real', () => {
    renderWelcome({ showDemo: false });

    expect(
      screen.queryByRole('button', { name: /Explorar la demo/ })
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Crear cuenta' })).toBeInTheDocument();
  });
});
