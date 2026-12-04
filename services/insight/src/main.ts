import { listen, onShutdown } from '@episodic/service-kit';
import { buildApp } from './app.ts';
import { startBackground } from './background.ts';
import { createRuntime } from './runtime.ts';

const rt = createRuntime('api');
const { config, logger, database, redis } = rt;

const app = await buildApp({
  db: database.db,
  queue: rt.queue,
  auth: rt.auth,
  logger,
  thresholds: rt.thresholds,
  readiness: [
    { name: 'postgres', check: database.ping },
    { name: 'redis', check: () => redis.ping() },
  ],
});
const stopBackground = config.RUN_WORKER ? await startBackground({ ...rt.generator, redis, queue: rt.queue }) : null;

await listen(app, { host: config.HOST, port: config.PORT, logger });
onShutdown({
  logger,
  app,
  delayMs: config.SHUTDOWN_DELAY_MS,
  cleanups: [() => stopBackground?.(), rt.closeQueue, () => database.close(), () => redis.quit()],
});
