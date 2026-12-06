// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FormField } from './FormField';

afterEach(() => {
  cleanup();
});

function renderField(props: { help?: string; error?: string }): HTMLInputElement {
  render(
    <FormField id="campo" label="Campo" value="" onChange={() => undefined} {...props} />
  );

  return screen.getByLabelText('Campo') as HTMLInputElement;
}

describe('FormField', () => {
  it('sin ayuda ni error no declara aria-describedby ni aria-invalid', () => {
    const input = renderField({});

    expect(input).not.toHaveAttribute('aria-describedby');
    expect(input).not.toHaveAttribute('aria-invalid');
  });

  it('describe el campo con la ayuda cuando no hay error', () => {
    const input = renderField({ help: 'Solo dígitos' });

    expect(input).toHaveAttribute('aria-describedby', 'campo-help');
    expect(document.getElementById('campo-help')).toHaveTextContent('Solo dígitos');
  });

  it('con error apunta solo al mensaje de error, porque la ayuda se oculta', () => {
    const input = renderField({ help: 'Solo dígitos', error: 'Falta el documento' });

    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-describedby', 'campo-error');
    expect(document.getElementById('campo-error')).toHaveTextContent(
      'Falta el documento'
    );
    expect(document.getElementById('campo-help')).toBeNull();
  });

  it('transmite step e inputMode al input', () => {
    render(
      <FormField
        id="coord"
        label="Coordenada"
        type="number"
        step="any"
        inputMode="decimal"
        value=""
        onChange={() => undefined}
      />
    );

    const input = screen.getByLabelText('Coordenada');
    expect(input).toHaveAttribute('step', 'any');
    expect(input).toHaveAttribute('inputmode', 'decimal');
  });
});
