import { BaseConfig, DatabaseConfig, flag, flagOn } from '@episodic/service-kit';
import { z } from 'zod';

export const Config = BaseConfig.extend(DatabaseConfig.shape).extend({
  SERVICE_NAME: z.string().default('catalog'),
  PORT: z.coerce.number().int().default(4002),
  /** Off only for A/B benchmarks of the cache's effect. */
  CACHE_ENABLED: flagOn,
  TVMAZE_BASE_URL: z.url().default('https://api.tvmaze.com'),
  SYNC_INTERVAL_MINUTES: z.coerce.number().int().min(5).default(360),
  /** Run the event consumer and sync jobs inside the API process (local dev). */
  RUN_WORKER: flag,
});
export type Config = z.infer<typeof Config>;

/** Locally every service shares one .env, so each reads its own <NAME>_DATABASE_URL. */
export const env = () => ({ ...process.env, DATABASE_URL: process.env.DATABASE_URL ?? process.env.CATALOG_DATABASE_URL });
