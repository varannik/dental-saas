import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // Many test files start their own database at once.
    hookTimeout: 60_000,
  },
});
