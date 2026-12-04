import { createServer, listen, onShutdown } from '@episodic/service-kit';
import { startBackground } from './background.ts';
import { createRuntime } from './runtime.ts';

const rt = createRuntime('worker');
const { config, logger, database, redis } = rt;

const stop = await startBackground({ ...rt.generator, redis, queue: rt.queue });

// The worker serves only health and metrics (KEDA scales it on queue depth).
const ops = await createServer({
  name: 'insight-worker',
  logger,
  auth: rt.auth,
  readiness: [
    { name: 'postgres', check: database.ping },
    { name: 'redis', check: () => redis.ping() },
  ],
});
await listen(ops, { host: config.HOST, port: config.PORT + 100, logger });
onShutdown({ logger, app: ops, delayMs: 0, cleanups: [stop, rt.closeQueue, () => database.close(), () => redis.quit()] });
