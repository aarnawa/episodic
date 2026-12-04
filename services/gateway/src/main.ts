import {
  InternalAuth,
  ServiceClient,
  createLogger,
  createRedis,
  initMetrics,
  listen,
  loadConfig,
  onShutdown,
} from '@episodic/service-kit';
import { buildApp } from './app.ts';
import { Config } from './config.ts';
import { LiveHub } from './live.ts';
import { Sessions } from './sessions.ts';

const config = loadConfig(Config);
initMetrics(config.SERVICE_NAME);
const logger = createLogger({ service: config.SERVICE_NAME, level: config.LOG_LEVEL, pretty: config.LOG_PRETTY });
const redis = createRedis(config.REDIS_URL, { name: config.SERVICE_NAME });
// Pub/sub needs its own connection; it is not timed (it blocks by design).
const subscriber = createRedis(config.REDIS_URL, { name: `${config.SERVICE_NAME}-live`, instrument: false });
const auth = new InternalAuth(config.INTERNAL_JWT_SECRET, config.SERVICE_NAME);
const client = (target: string, baseUrl: string) => new ServiceClient({ target, baseUrl, auth, logger, timeoutMs: config.UPSTREAM_TIMEOUT_MS });

const app = await buildApp({
  upstreams: {
    identity: client('identity', config.IDENTITY_URL),
    catalog: client('catalog', config.CATALOG_URL),
    journal: client('journal', config.JOURNAL_URL),
    discussion: client('discussion', config.DISCUSSION_URL),
    insight: client('insight', config.INSIGHT_URL),
  },
  sessions: new Sessions(redis, config.SESSION_TTL_DAYS),
  redis,
  hub: new LiveHub(subscriber, logger),
  auth,
  logger,
  allowedOrigins: config.ALLOWED_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean),
  secureCookies: config.NODE_ENV === 'production',
  timeoutMs: config.UPSTREAM_TIMEOUT_MS,
  readiness: [{ name: 'redis', check: () => redis.ping() }],
});

await listen(app, { host: config.HOST, port: config.PORT, logger });
onShutdown({
  logger,
  app,
  delayMs: config.SHUTDOWN_DELAY_MS,
  cleanups: [() => subscriber.quit(), () => redis.quit()],
});
