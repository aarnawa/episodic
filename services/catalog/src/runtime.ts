import { EventPublisher } from '@episodic/events';
import { createDatabase, createLogger, createRedis, initMetrics, loadConfig } from '@episodic/service-kit';
import { createCaches } from './caches.ts';
import { Config, env } from './config.ts';
import * as schema from './db/schema.ts';
import { TvmazeProvider } from './provider.ts';

/** Connections and collaborators shared by the API and worker entry points. */
export function createRuntime(role: 'api' | 'worker') {
  const config = loadConfig(Config, env());
  const name = role === 'api' ? config.SERVICE_NAME : `${config.SERVICE_NAME}-worker`;
  initMetrics(name);
  const logger = createLogger({ service: name, level: config.LOG_LEVEL, pretty: config.LOG_PRETTY });
  const database = createDatabase({ url: config.DATABASE_URL, schema, max: config.DATABASE_POOL_MAX, applicationName: name });
  const redis = createRedis(config.REDIS_URL, { name });
  const caches = createCaches(redis, config.CACHE_ENABLED);
  const provider = new TvmazeProvider({ baseUrl: config.TVMAZE_BASE_URL, logger });
  const events = new EventPublisher({ redis, producer: config.SERVICE_NAME, logger });
  return { config, logger, database, redis, caches, provider, events, db: database.db };
}
