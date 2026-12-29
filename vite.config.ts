import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import path from 'node:path';

const realRoot = fs.realpathSync(__dirname);

export default defineConfig({
  root: realRoot,
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: {
    preserveSymlinks: true,
    alias: {
      '@shared': path.resolve(realRoot, 'shared'),
      '@': path.resolve(realRoot, 'src'),
    },
  },
  server: {
    port: 5173,
    fs: {
      allow: [realRoot, process.cwd()],
    },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:18080',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
