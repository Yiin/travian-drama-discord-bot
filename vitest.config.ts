import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // web/ has its own vitest run (`npm run web:test`).
    exclude: ['**/node_modules/**', '**/dist/**', 'web/**'],
  },
});
