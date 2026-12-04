import { BaseConfig, DatabaseConfig, flagOn } from '@episodic/service-kit';
import { z } from 'zod';

export const Config = BaseConfig.extend(DatabaseConfig.shape).extend({
  SERVICE_NAME: z.string().default('journal'),
  PORT: z.coerce.number().int().default(4003),
  /** Consume identity and discussion events for the feed. Every replica joins the same group. */
  RUN_CONSUMERS: flagOn,
});
export type Config = z.infer<typeof Config>;

/** Locally every service shares one .env, so each reads its own <NAME>_DATABASE_URL. */
export const env = () => ({ ...process.env, DATABASE_URL: process.env.DATABASE_URL ?? process.env.JOURNAL_DATABASE_URL });
