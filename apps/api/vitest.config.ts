import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    minWorkers: 1,
    maxWorkers: 3,
    testTimeout: 60000,
    hookTimeout: 60000,
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/lib/workingCalendar.ts'],
    },
  },
});
