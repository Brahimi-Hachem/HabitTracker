import { defineConfig, loadEnv } from 'vite';
import preact from '@preact/preset-vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const raw = env.VITE_BASE || process.env.VITE_BASE || '/HabitTracker/';
  const base = raw.endsWith('/') ? raw : `${raw}/`;

  return {
    base,
    plugins: [
      preact(),
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: false,
        includeAssets: ['favicon.svg', 'icons/*.png'],
        manifest: {
          name: 'Habits',
          short_name: 'Habits',
          description: 'Track your daily habits, offline.',
          id: './',
          start_url: './',
          scope: './',
          display: 'standalone',
          background_color: '#f6f7f4',
          theme_color: '#2f7d6d',
          icons: [
            { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,png,svg,webmanifest}'],
          importScripts: ['push-sw.js'],
        },
      }),
    ],
  };
});
