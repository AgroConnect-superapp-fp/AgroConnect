import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import eslintPluginPrettier from 'eslint-plugin-prettier/recommended';

export default tseslint.config(
  { ignores: [
    'dist',
    'node_modules',
    '*.config.js',
    '*.config.ts',
    // Generado por openapi-typescript: su formato lo controla el generador.
    'src/shared/api/openapi.d.ts',
  ] },

  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2024,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true },
      ],

      // SPEC §12.2 prohíbe `any`: `no-explicit-any` y `no-empty-object-type` vienen
      // activas en `tseslint.configs.recommended` (hoy hay 0 usos). Los tipos
      // deficientes de Leaflet se resuelven con `unknown` y guardas de tipo.
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],

      // SPEC §12: prohibido console.log en producción. Se permite el logger
      // de desarrollo (devLog) y los errores/avisos legítimos.
      'no-console': ['error', { allow: ['error', 'warn'] }],

      'prefer-const': 'error',
      'no-var': 'error',
      eqeqeq: ['error', 'always'],
    },
  },

  prettier,
  eslintPluginPrettier
);
