import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'node',
    setupFiles: ['./src/test/setup.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary'],
      // El umbral mide lógica crítica: servicios, API, hooks, routing, guards,
      // sesión, validación de formularios, tipos y utilidades, más las pantallas
      // que tienen pruebas de componente. El resto de pantallas y la composición
      // de rutas se cubren con E2E; `screenRoutes` y los hooks de Leaflet/upload
      // quedan fuera.
      include: [
        'src/services/**/*.ts',
        'src/shared/**/*.ts',
        'src/hooks/**/*.ts',
        'src/app/routing.ts',
        'src/app/guards.tsx',
        'src/auth/session/*.ts',
        'src/auth/context/AuthProvider.tsx',
        'src/auth/context/authReducer.ts',
        'src/auth/hooks/*.ts',
        'src/auth/schemas/registerErrors.ts',
        'src/auth/components/SessionNotice.tsx',
        'src/auth/components/SessionPendingScreen.tsx',
        'src/auth/screens/LoginScreen.tsx',
        'src/auth/screens/VerifyEmailScreen.tsx',
        'src/marketplace/publishProductForm.ts',
        'src/marketplace/PublishProductScreen.tsx',
        'src/types/**/*.ts',
        'src/utils/**/*.ts',
      ],
      exclude: [
        'src/**/*.test.*',
        'src/hooks/useLeafletDraw.ts',
        'src/hooks/useImageUpload.ts',
      ],
      thresholds: {
        statements: 80,
        branches: 80,
        functions: 80,
        lines: 80,
      },
    },
  },
});
