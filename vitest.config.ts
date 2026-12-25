import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@pos/shared': path.resolve(__dirname, 'packages/shared/src/index.ts'),
    },
  },
  test: {
    globals: true,
    environment: 'node',
    setupFiles: ['./apps/web/src/__tests__/testSetup.ts'],
    include: [
      'packages/**/*.test.ts',
      'apps/api/**/*.test.ts',
      'apps/web/**/*.test.{ts,tsx}',
      'tests/**/*.test.ts',
    ],
    testTimeout: 15000,
    hookTimeout: 15000,
  },
});
