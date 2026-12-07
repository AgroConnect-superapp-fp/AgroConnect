import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      // Módulo virtual de vite-plugin-pwa: solo existe dentro del build de Vite.
      'virtual:pwa-register': fileURLToPath(
        new URL('./src/test/stubs/pwa-register.ts', import.meta.url)
      ),
    },
  },
  test: {
    // Por defecto Vitest sustituye todo CSS por una cadena vacía. Las pruebas de
    // tipografías leen el texto de fonts.css e index.css con `?raw`.
    css: { include: [/(fonts|index)\.css\?raw$/] },
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'node',
    setupFiles: ['./src/test/setup.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary'],
      // El umbral mide lógica crítica: servicios, API, hooks, routing, guards,
      // tipos y utilidades. Las pantallas y la composición de rutas se cubren
      // con E2E; `screenRoutes` y los hooks de Leaflet/upload quedan fuera.
      include: [
        'src/services/**/*.ts',
        'src/shared/**/*.ts',
        'src/hooks/**/*.ts',
        'src/app/routing.ts',
        'src/app/guards.tsx',
        'src/types/**/*.ts',
        'src/utils/**/*.ts',
        // Ampliación por fases del alcance del umbral (H1): solo lo que ya tiene
        // pruebas de comportamiento con jsdom y Testing Library, con `fetch`
        // simulado en la frontera. Fase 1: componentes compartidos, vista del
        // catálogo, PWA y avisos globales.
        'src/shared/**/*.tsx',
        'src/features/marketplace/catalogView.ts',
        'src/pwa/*.{ts,tsx}',
        'src/app/AppStatus.tsx',
        'src/app/ConnectionNotice.tsx',
        'src/app/RouteErrorScreen.tsx',
        // Fase 2: marketplace público (catálogo, cabecera, pie y detalle).
        'src/MarketplacePrototype.tsx',
        'src/features/marketplace/components/CropDistribution.tsx',
        'src/features/marketplace/components/FiltersPanel.tsx',
        'src/features/marketplace/components/MarketplaceFooter.tsx',
        'src/features/marketplace/components/MarketplaceShell.tsx',
        'src/features/marketplace/components/ResultsList.tsx',
        'src/components/ui/PropertyDetailModal.tsx',
        // Fase 3: pantallas con pruebas de componente (portada, panel y moderación).
        'src/auth/screens/WelcomeScreen.tsx',
        'src/auth/screens/DashboardScreen.tsx',
        'src/auth/screens/ModerationScreen.tsx',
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
