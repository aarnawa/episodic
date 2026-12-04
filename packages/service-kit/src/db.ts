import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { dbDuration } from './metrics.ts';

const OPERATIONS = new Set(['select', 'insert', 'update', 'delete', 'with']);

const operationOf = (sql: unknown): string => {
  const text = typeof sql === 'string' ? sql : (sql as { text?: string } | null)?.text;
  const first = text?.trimStart().slice(0, 8).split(/\s/)[0]?.toLowerCase() ?? 'other';
  return OPERATIONS.has(first) ? first : 'other';
};

type Queryable = { query: (...args: never[]) => unknown };

/** Wrap `query` so every statement is timed into `db_query_duration_seconds`. */
function instrument(target: Queryable): void {
  const original = target.query.bind(target) as (...args: unknown[]) => unknown;
  (target as { query: unknown }).query = (...args: unknown[]) => {
    const end = dbDuration.startTimer({ operation: operationOf(args[0]) });
    const result = original(...args);
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      return (result as Promise<unknown>).finally(() => end());
    }
    end();
    return result;
  };
}

export interface Database<S extends Record<string, unknown>> {
  db: NodePgDatabase<S>;
  pool: pg.Pool;
  ping: () => Promise<void>;
  close: () => Promise<void>;
}

export function createDatabase<S extends Record<string, unknown>>(opts: {
  url: string;
  schema: S;
  max?: number;
  applicationName: string;
}): Database<S> {
  const pool = new pg.Pool({
    connectionString: opts.url,
    max: opts.max ?? 10,
    application_name: opts.applicationName,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 10_000,
  });
  instrument(pool as unknown as Queryable);
  pool.on('connect', (client) => instrument(client as unknown as Queryable));
  pool.on('error', () => {
    /* idle client errors surface on the next query; readiness reports them */
  });
  const db = drizzle({ client: pool, schema: opts.schema });
  return {
    db,
    pool,
    ping: async () => {
      await pool.query('select 1');
    },
    close: () => pool.end(),
  };
}

/**
 * Apply a service's SQL migrations. Every pod runs this in an init container, so it holds a
 * Postgres advisory lock per schema: concurrent replicas wait their turn and then find
 * nothing left to do.
 */
export async function runMigrations(opts: { url: string; folder: string; schema: string }): Promise<void> {
  const lock = new pg.Client({ connectionString: opts.url });
  const pool = new pg.Pool({ connectionString: opts.url, max: 1 });
  await lock.connect();
  try {
    await lock.query('select pg_advisory_lock(hashtext($1))', [`episodic:migrate:${opts.schema}`]);
    await pool.query(`create schema if not exists "${opts.schema}"`);
    await migrate(drizzle({ client: pool }), {
      migrationsFolder: opts.folder,
      migrationsSchema: opts.schema,
      migrationsTable: '__migrations',
    });
  } finally {
    await pool.end();
    // Closing the session releases the lock, even if the migration failed.
    await lock.end();
  }
}
