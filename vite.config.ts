/// <reference types="vitest/config" />
import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig(({ command }) => ({
  envDir: command === 'build' ? false : undefined,
  plugins: [react()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  // Tauri ouvre une URL fixe (voir src-tauri/tauri.conf.json) et le serveur opencode
  // n'autorise en CORS que cette origine : mieux vaut échouer que changer de port en silence.
  server: { port: 1420, strictPort: true },
  clearScreen: false,
  envPrefix: command === 'build' ? [] : ['VITE_', 'TAURI_ENV_'],
  build: {
    // WebView2 est un Chromium récent : inutile de transpiler vers de vieilles cibles.
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
}));
