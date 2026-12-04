import { BaseConfig } from '@episodic/service-kit';
import { z } from 'zod';

export const Config = BaseConfig.extend({
  SERVICE_NAME: z.string().default('gateway'),
  PORT: z.coerce.number().int().default(4000),
  IDENTITY_URL: z.url().default('http://localhost:4001'),
  CATALOG_URL: z.url().default('http://localhost:4002'),
  JOURNAL_URL: z.url().default('http://localhost:4003'),
  DISCUSSION_URL: z.url().default('http://localhost:4004'),
  INSIGHT_URL: z.url().default('http://localhost:4005'),
  /** Browser origins allowed to send writes (CSRF defence alongside SameSite cookies). */
  ALLOWED_ORIGINS: z.string().default('http://localhost:3000'),
  SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  /** Default deadline for each upstream call made while building a page. */
  UPSTREAM_TIMEOUT_MS: z.coerce.number().int().min(100).default(1500),
});
export type Config = z.infer<typeof Config>;
