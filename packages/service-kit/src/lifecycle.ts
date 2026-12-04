import type { Logger } from './logger.ts';
import { buildInfo } from './metrics.ts';
import type { App } from './server.ts';

export type Cleanup = () => Promise<unknown> | unknown;

/**
 * Graceful shutdown on SIGTERM/SIGINT: fail readiness first so the load balancer
 * stops routing, wait SHUTDOWN_DELAY_MS for endpoints to update, drain in-flight
 * requests, then close workers and connections in reverse order.
 */
export function onShutdown(opts: {
  logger: Logger;
  app?: App;
  delayMs: number;
  cleanups: Cleanup[];
  forceAfterMs?: number;
}): void {
  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    opts.logger.info({ signal }, 'shutting down');
    const force = setTimeout(() => {
      opts.logger.error('shutdown took too long, exiting');
      process.exit(1);
    }, opts.forceAfterMs ?? 25_000);
    force.unref();
    try {
      (opts.app as unknown as { markNotReady?: () => void })?.markNotReady?.();
      if (opts.delayMs > 0) await new Promise((r) => setTimeout(r, opts.delayMs));
      await opts.app?.close();
      for (const cleanup of [...opts.cleanups].reverse()) {
        await Promise.resolve(cleanup()).catch((err: unknown) => opts.logger.warn({ err }, 'cleanup failed'));
      }
      opts.logger.info('stopped');
      process.exit(0);
    } catch (err) {
      opts.logger.error({ err }, 'shutdown failed');
      process.exit(1);
    }
  };
  process.once('SIGTERM', () => void stop('SIGTERM'));
  process.once('SIGINT', () => void stop('SIGINT'));
}

export async function listen(app: App, opts: { host: string; port: number; logger: Logger }): Promise<void> {
  buildInfo.set({ version: process.env.APP_VERSION ?? 'dev', commit: process.env.GIT_SHA ?? 'local' }, 1);
  await app.listen({ host: opts.host, port: opts.port });
  opts.logger.info({ port: opts.port }, 'listening');
}
