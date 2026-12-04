import { runMigrations } from '@episodic/service-kit';
import { fileURLToPath } from 'node:url';

const url = process.env.DATABASE_URL ?? process.env.JOURNAL_DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');
await runMigrations({ url, schema: 'journal', folder: fileURLToPath(new URL('../drizzle', import.meta.url)) });
console.log('journal: migrations applied');
