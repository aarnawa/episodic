// Post-process drizzle-kit output so migrations run cleanly in every environment:
// - `CREATE SCHEMA "x";` becomes idempotent, because each schema is created ahead of time
//   (by the Postgres init script locally and the Helm chart in Kubernetes).
// - Migrations that use trigram indexes first ensure pg_trgm exists. It is a trusted
//   extension, so the service role can create it; locally the init script already has.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2] ?? 'drizzle';
const TRGM = 'CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;\n--> statement-breakpoint\n';
for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql'))) {
  const path = join(dir, file);
  const sql = readFileSync(path, 'utf8');
  let patched = sql.replace(/CREATE SCHEMA "([^"]+)";/g, 'CREATE SCHEMA IF NOT EXISTS "$1";');
  if (patched.includes('gin_trgm_ops') && !patched.includes('pg_trgm')) patched = TRGM + patched;
  if (patched !== sql) writeFileSync(path, patched);
}
