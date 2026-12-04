import { createServer, InternalAuth, listen, onShutdown } from '@episodic/service-kit';
import { startBackground } from './background.ts';
import { createRuntime } from './runtime.ts';

const rt = createRuntime('worker');
const { config, logger, database, redis } = rt;

const stop = await startBackground({ ...rt, syncIntervalMinutes: config.SYNC_INTERVAL_MINUTES });

// The worker serves only health and metrics.
const ops = await createServer({
  name: 'catalog-worker',
  logger,
  auth: new InternalAuth(config.INTERNAL_JWT_SECRET, 'catalog-worker'),
  readiness: [
    { name: 'postgres', check: database.ping },
    { name: 'redis', check: () => redis.ping() },
  ],
});
await listen(ops, { host: config.HOST, port: config.PORT + 100, logger });
onShutdown({ logger, app: ops, delayMs: 0, cleanups: [stop, () => database.close(), () => redis.quit()] });
