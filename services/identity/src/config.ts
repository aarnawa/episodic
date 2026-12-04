import { BaseConfig, DatabaseConfig } from '@episodic/service-kit';
import { z } from 'zod';

export const Config = BaseConfig.extend(DatabaseConfig.shape).extend({
  SERVICE_NAME: z.string().default('identity'),
  PORT: z.coerce.number().int().default(4001),
  /** Comma-separated handles that get the admin role when they register. */
  ADMIN_HANDLES: z.string().default(''),
});
export type Config = z.infer<typeof Config>;

/** Locally every service shares one .env, so each reads its own <NAME>_DATABASE_URL. */
export const env = () => ({ ...process.env, DATABASE_URL: process.env.DATABASE_URL ?? process.env.IDENTITY_DATABASE_URL });
