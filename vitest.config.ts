import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'edge-runtime',
    include: ['convex/**/*.test.ts'],
    server: {
      deps: {
        inline: ['convex'],
      },
    },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary', 'html'],
      include: ['convex/**/*.ts'],
      exclude: ['convex/_generated/**', 'convex/*.test.ts'],
    },
  },
});
