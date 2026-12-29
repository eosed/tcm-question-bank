import { defineConfig } from 'vitest/config';
import fs from 'node:fs';
import path from 'node:path';

const realRoot = fs.realpathSync(__dirname);

export default defineConfig({
  root: realRoot,
  server: {
    fs: {
      allow: [realRoot, process.cwd()],
    },
  },
  resolve: {
    preserveSymlinks: true,
    alias: {
      '@shared': path.resolve(realRoot, 'shared'),
      '@': path.resolve(realRoot, 'src'),
    },
  },
  test: {
    environment: 'node',
    globals: false,
    include: ['tests/**/*.test.ts'],
    testTimeout: 20000,
  },
});
