import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 20_000,
    // node:sqlite is a Node built-in; keep it external.
    server: { deps: { external: [/^node:/] } },
  },
});
