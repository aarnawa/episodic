import { InternalAuth, listen, onShutdown } from '@episodic/service-kit';
import { buildApp } from './app.ts';
import { startBackground } from './background.ts';
import { createRuntime } from './runtime.ts';

const rt = createRuntime('api');
const { config, logger, database, redis } = rt;

const app = await buildApp({
  ...rt,
  auth: new InternalAuth(config.INTERNAL_JWT_SECRET, config.SERVICE_NAME),
  readiness: [
    { name: 'postgres', check: database.ping },
    { name: 'redis', check: () => redis.ping() },
  ],
});

const stopBackground = config.RUN_WORKER
  ? await startBackground({ ...rt, syncIntervalMinutes: config.SYNC_INTERVAL_MINUTES })
  : null;

await listen(app, { host: config.HOST, port: config.PORT, logger });
onShutdown({
  logger,
  app,
  delayMs: config.SHUTDOWN_DELAY_MS,
  cleanups: [() => stopBackground?.(), () => database.close(), () => redis.quit()],
});
