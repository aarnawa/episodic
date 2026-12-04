import { EventPublisher } from '@episodic/events';
import {
  InternalAuth,
  createDatabase,
  createLogger,
  createRedis,
  initMetrics,
  listen,
  loadConfig,
  onShutdown,
} from '@episodic/service-kit';
import { buildApp } from './app.ts';
import { Config, env } from './config.ts';
import * as schema from './db/schema.ts';

const config = loadConfig(Config, env());
initMetrics(config.SERVICE_NAME);
const logger = createLogger({ service: config.SERVICE_NAME, level: config.LOG_LEVEL, pretty: config.LOG_PRETTY });
const database = createDatabase({
  url: config.DATABASE_URL,
  schema,
  max: config.DATABASE_POOL_MAX,
  applicationName: config.SERVICE_NAME,
});
const redis = createRedis(config.REDIS_URL, { name: config.SERVICE_NAME });

const app = await buildApp({
  db: database.db,
  events: new EventPublisher({ redis, producer: config.SERVICE_NAME, logger }),
  auth: new InternalAuth(config.INTERNAL_JWT_SECRET, config.SERVICE_NAME),
  logger,
  adminHandles: config.ADMIN_HANDLES.split(',').map((h) => h.trim()).filter(Boolean),
  readiness: [
    { name: 'postgres', check: database.ping },
    { name: 'redis', check: () => redis.ping() },
  ],
});

await listen(app, { host: config.HOST, port: config.PORT, logger });
onShutdown({
  logger,
  app,
  delayMs: config.SHUTDOWN_DELAY_MS,
  cleanups: [() => database.close(), () => redis.quit()],
});
