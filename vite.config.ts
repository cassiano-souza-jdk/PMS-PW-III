import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const currentDir = path.dirname(fileURLToPath(import.meta.url));

function resolveManualChunk(id: string): string | undefined {
  const normalized = id.replace(/\\/g, '/');

  if (normalized.includes('/src/shared/i18n/messages/pt-BR.ts')) {
    return 'pms-i18n-pt-br';
  }

  if (normalized.includes('/src/app/composition/') && normalized.includes('msw-handlers')) {
    return 'pms-msw-handlers';
  }

  if (
    /\/src\/modules\/[^/]+\/domain\//.test(normalized) ||
    normalized.includes('/src/shared/kernel/') ||
    normalized.includes('/src/shared/errors/')
  ) {
    return 'pms-domain';
  }

  if (
    /\/src\/modules\/[^/]+\/infrastructure\//.test(normalized) ||
    normalized.includes('/src/shared/persistence/')
  ) {
    return 'pms-repositories';
  }

  if (
    /\/src\/modules\/[^/]+\/application\//.test(normalized) ||
    /\/src\/modules\/[^/]+\/index\.ts$/.test(normalized)
  ) {
    return 'pms-services';
  }

  if (!normalized.includes('/node_modules/')) {
    return undefined;
  }

  if (normalized.includes('/node_modules/msw/') || normalized.includes('/node_modules/@mswjs/')) {
    return 'vendor-msw';
  }

  if (
    normalized.includes('/node_modules/react/') ||
    normalized.includes('/node_modules/react-dom/') ||
    normalized.includes('/node_modules/react-router/') ||
    normalized.includes('/node_modules/scheduler/')
  ) {
    return 'vendor-react';
  }

  if (
    normalized.includes('/node_modules/react-intl/') ||
    normalized.includes('/node_modules/@formatjs/')
  ) {
    return 'vendor-intl';
  }

  if (normalized.includes('/node_modules/dexie/')) {
    return 'vendor-dexie';
  }

  if (normalized.includes('/node_modules/zod/')) {
    return 'vendor-zod';
  }

  if (normalized.includes('/node_modules/@tabler/icons-react/')) {
    return 'vendor-icons';
  }

  if (
    normalized.includes('/node_modules/react-hook-form/') ||
    normalized.includes('/node_modules/@hookform/')
  ) {
    return 'vendor-forms';
  }

  if (normalized.includes('/node_modules/@dnd-kit/')) {
    return 'vendor-dnd';
  }

  if (
    normalized.includes('/node_modules/recharts/') ||
    normalized.includes('/node_modules/d3-') ||
    normalized.includes('/node_modules/victory-vendor/')
  ) {
    return 'vendor-charts';
  }

  return undefined;
}

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      filename: 'sw.js',
      registerType: 'prompt',
      injectRegister: null,
      devOptions: {
        enabled: false,
      },
      manifest: {
        name: 'PMS — Project Management System',
        short_name: 'PMS',
        description: 'Protótipo frontend local para gestão de projetos, Kanban, fluxos e feedback.',
        lang: 'pt-BR',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#0f172a',
        icons: [
          {
            src: '/icons/pms-icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icons/pms-icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: '/icons/pms-icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}'],
        globIgnores: ['**/mockServiceWorker.js'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(currentDir, './src'),
    },
  },
  build: {
    sourcemap: false,
    chunkSizeWarningLimit: 500,
    rollupOptions: {
      output: {
        manualChunks: resolveManualChunk,
      },
    },
  },
});
