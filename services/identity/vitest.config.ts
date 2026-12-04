import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['@episodic/testkit/global-setup'],
    testTimeout: 30_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
