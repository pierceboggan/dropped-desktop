import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}', 'electron/**/*.{mjs,cjs}'],
      exclude: [
        'src/**/*.test.ts',
        'src/**/test-fixtures.ts',
        'src/**/*.test-helper.ts',
      ],
      reporter: ['text', 'html', 'lcov'],
    },
  },
});
