import { createLogger, createRedis, runMigrations, type Redis } from '@episodic/service-kit';
import { TEST_SECRET } from '@episodic/service-kit/testing';
import pg from 'pg';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { inject } from 'vitest';
import type {} from './context.ts';

export { TEST_SECRET };

export const testLogger = () => createLogger({ service: 'test', level: process.env.TEST_LOG_LEVEL ?? 'silent' });

/** Migrate a service schema in the shared test database and return its URL. */
export async function migratedDatabase(opts: { schema: string; folder: string }): Promise<string> {
  const url = inject('databaseUrl');
  await runMigrations({ url, folder: opts.folder, schema: opts.schema });
  return url;
}

/** The per-service roles and schemas that docker compose creates (the Helm chart mirrors it). */
const ROLES_SQL = fileURLToPath(new URL('../../../deploy/compose/postgres-init.sql', import.meta.url));

/**
 * Migrate the way production does: as the service's own login role rather than a superuser,
 * with several replicas starting at once, on an empty schema the role owns. Returns what was
 * applied, so a missing privilege or a race fails the test instead of a deploy.
 */
export async function migrateAsServiceRole(opts: { schema: string; folder: string; replicas?: number }) {
  const adminUrl = inject('databaseUrl');
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query(readFileSync(ROLES_SQL, 'utf8'));
    await admin.query(`drop schema if exists "${opts.schema}" cascade`);
    await admin.query(`create schema "${opts.schema}" authorization "${opts.schema}"`);
  } finally {
    await admin.end();
  }

  const role = new URL(adminUrl);
  role.username = opts.schema;
  role.password = `${opts.schema}_dev`;
  const url = role.toString();
  await Promise.all(
    Array.from({ length: opts.replicas ?? 3 }, () => runMigrations({ url, folder: opts.folder, schema: opts.schema })),
  );

  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const applied = await client.query<{ n: number }>(`select count(*)::int as n from "${opts.schema}".__migrations`);
    const tables = await client.query<{ tablename: string; tableowner: string }>(
      `select tablename, tableowner from pg_tables where schemaname = $1 and tablename <> '__migrations'`,
      [opts.schema],
    );
    return {
      applied: applied.rows[0]!.n,
      expected: readdirSync(opts.folder).filter((f) => f.endsWith('.sql')).length,
      tables: tables.rows.length,
      ownedByOthers: tables.rows.filter((t) => t.tableowner !== opts.schema).map((t) => t.tablename),
    };
  } finally {
    await client.end();
  }
}

/** Remove every row from a service's tables between tests. */
export async function truncateSchema(url: string, schema: string): Promise<void> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query<{ tablename: string }>(
      `select tablename from pg_tables where schemaname = $1 and tablename <> '__migrations'`,
      [schema],
    );
    if (rows.length) {
      await client.query(`truncate ${rows.map((r) => `"${schema}"."${r.tablename}"`).join(', ')} cascade`);
    }
  } finally {
    await client.end();
  }
}

export function testRedis(db = 0): Redis {
  return createRedis(inject('redisUrl'), { name: 'test', db, instrument: true });
}

export async function flushRedis(redis: Redis): Promise<void> {
  await redis.flushdb();
}
