import { runMigrations } from '@episodic/service-kit';
import { fileURLToPath } from 'node:url';

const url = process.env.DATABASE_URL ?? process.env.IDENTITY_DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');
await runMigrations({ url, schema: 'identity', folder: fileURLToPath(new URL('../drizzle', import.meta.url)) });
console.log('identity: migrations applied');
