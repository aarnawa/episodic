import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import type { TestProject } from 'vitest/node';

import type {} from './context.ts';

let pg: StartedPostgreSqlContainer | undefined;
let redis: StartedRedisContainer | undefined;

/** One Postgres and one Redis container per test run, shared by every file. */
export async function setup(project: TestProject): Promise<void> {
  [pg, redis] = await Promise.all([
    new PostgreSqlContainer('postgres:17-alpine').withDatabase('episodic').start(),
    new RedisContainer('redis:8-alpine').start(),
  ]);
  project.provide('databaseUrl', pg.getConnectionUri());
  project.provide('redisUrl', redis.getConnectionUrl());
}

export async function teardown(): Promise<void> {
  await Promise.all([pg?.stop(), redis?.stop()]);
}
