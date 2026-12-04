import { join } from 'node:path';
import type { NextConfig } from 'next';

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: join(import.meta.dirname, '../..'),
  // Posters come straight from TVmaze in the sizes it offers, so Next's image resizer stays off
  // and its 20 MB native library stays out of the container image.
  images: { unoptimized: true },
  outputFileTracingExcludes: { '*': ['**/node_modules/sharp/**', '**/node_modules/@img/**', '**/sharp@*/**', '**/@img+*/**'] },
  transpilePackages: ['@episodic/contracts'],
  poweredByHeader: false,
  turbopack: { root: join(import.meta.dirname, '../..') },
};
export default config;
