import { BaseConfig, DatabaseConfig, flag, flagOn } from '@episodic/service-kit';
import { z } from 'zod';

export const Config = BaseConfig.extend(DatabaseConfig.shape).extend({
  SERVICE_NAME: z.string().default('insight'),
  PORT: z.coerce.number().int().default(4005),
  /** Without a key, overviews come from the free extractive Preview provider. An empty one counts as none. */
  ANTHROPIC_API_KEY: z
    .string()
    .trim()
    .transform((key) => key || undefined)
    .optional(),
  AI_MODEL: z.string().default('claude-sonnet-5-5'),
  AI_EFFORT: z.enum(['low', 'medium', 'high']).default('medium'),
  /** Server-side refusal fallback (on by default). */
  AI_FALLBACKS: flagOn,
  AI_DAILY_BUDGET_USD: z.coerce.number().min(0).default(2),
  AI_MIN_INPUTS: z.coerce.number().int().min(1).default(10),
  AI_MAX_INPUT_POSTS: z.coerce.number().int().min(10).max(1000).default(400),
  AI_MIN_CITATION_VALIDITY: z.coerce.number().min(0).max(1).default(0.95),
  DISCUSSION_URL: z.url().default('http://localhost:4004'),
  JOURNAL_URL: z.url().default('http://localhost:4003'),
  CATALOG_URL: z.url().default('http://localhost:4002'),
  /** Run the worker inside the API process (local dev). */
  RUN_WORKER: flag,
});
export type Config = z.infer<typeof Config>;

/** Locally every service shares one .env, so each reads its own <NAME>_DATABASE_URL. */
export const env = () => ({ ...process.env, DATABASE_URL: process.env.DATABASE_URL ?? process.env.INSIGHT_DATABASE_URL });
