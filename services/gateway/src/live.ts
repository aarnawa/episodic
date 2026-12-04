import { LiveMessage, liveChannel } from '@episodic/contracts';
import type { App, Logger, Redis } from '@episodic/service-kit';
import { z } from 'zod';
import { sseConnections, sseDeliveryLag, sseMessages } from './metrics.ts';

type Listener = (message: LiveMessage) => void;

/**
 * Fans Redis pub/sub out to SSE connections. One subscriber connection per pod; a channel is
 * subscribed while at least one browser on this pod listens to it.
 */
export class LiveHub {
  readonly #sub: Redis;
  readonly #logger: Logger;
  readonly #listeners = new Map<string, Set<Listener>>();

  constructor(subscriber: Redis, logger: Logger) {
    this.#sub = subscriber;
    this.#logger = logger;
    this.#sub.on('message', (channel: string, raw: string) => {
      let data: unknown;
      try {
        data = JSON.parse(raw);
      } catch {
        return;
      }
      const parsed = LiveMessage.safeParse(data);
      if (!parsed.success) return;
      for (const listener of this.#listeners.get(channel) ?? []) listener(parsed.data);
    });
  }

  get channels(): number {
    return this.#listeners.size;
  }

  async listen(channels: string[], listener: Listener): Promise<() => Promise<void>> {
    const fresh: string[] = [];
    for (const channel of channels) {
      let set = this.#listeners.get(channel);
      if (!set) {
        set = new Set();
        this.#listeners.set(channel, set);
        fresh.push(channel);
      }
      set.add(listener);
    }
    if (fresh.length) await this.#sub.subscribe(...fresh);
    return async () => {
      const idle: string[] = [];
      for (const channel of channels) {
        const set = this.#listeners.get(channel);
        set?.delete(listener);
        if (set && !set.size) {
          this.#listeners.delete(channel);
          idle.push(channel);
        }
      }
      if (idle.length) await this.#sub.unsubscribe(...idle).catch((err) => this.#logger.warn({ err: String(err) }, 'unsubscribe failed'));
    };
  }
}

const LiveQuery = z.object({
  threads: z.string().max(800).optional(),
  shows: z.string().max(400).optional(),
});
const uuid = z.uuid();

/**
 * GET /v1/live?threads=<id,id>&shows=<id> — Server-Sent Events.
 * Sends `post.created`, `post.voted` and `overview.updated` messages; a comment line every
 * 25 seconds keeps proxies from closing the connection.
 */
export function registerLiveRoute(app: App, hub: LiveHub, opts: { heartbeatMs?: number } = {}): void {
  app.get('/v1/live', { schema: { hide: true } }, async (req, reply) => {
    const q = LiveQuery.safeParse(req.query);
    const ids = (s?: string) => (s ?? '').split(',').filter((x) => uuid.safeParse(x).success).slice(0, 20);
    const channels = q.success
      ? [...ids(q.data.threads).map(liveChannel.thread), ...ids(q.data.shows).map(liveChannel.overview)]
      : [];
    if (!channels.length) {
      return reply.code(400).type('application/problem+json').send({
        type: 'about:blank',
        title: 'Bad request',
        status: 400,
        detail: 'Pass threads=<ids> and/or shows=<ids> to listen to.',
      });
    }

    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write('retry: 5000\n: connected\n\n');
    sseConnections.inc();

    const stop = await hub.listen(channels, (message) => {
      res.write(`event: ${message.kind}\ndata: ${JSON.stringify(message)}\n\n`);
      sseMessages.inc({ kind: message.kind });
      sseDeliveryLag.observe({ kind: message.kind }, Math.max(0, (Date.now() - Date.parse(message.occurredAt)) / 1000));
    });
    const heartbeat = setInterval(() => res.write(': ping\n\n'), opts.heartbeatMs ?? 25_000);

    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      sseConnections.dec();
      void stop();
    };
    req.raw.on('close', close);
    res.on('error', close);
  });
}
