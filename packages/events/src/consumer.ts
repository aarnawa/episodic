import { EventEnvelope, eventSchemas, type EventPayload, type EventType } from '@episodic/contracts';
import type { Logger, Redis } from '@episodic/service-kit';
import { context, propagation, trace, SpanKind, SpanStatusCode } from '@opentelemetry/api';
import { hostname } from 'node:os';
import {
  consumerLag,
  consumerPending,
  dlqSize,
  eventEndToEnd,
  eventProcessing,
  eventsConsumed,
} from './metrics.ts';

export type Handlers = {
  [T in EventType]?: (payload: EventPayload<T>, envelope: EventEnvelope) => Promise<void>;
};

export interface ConsumerOptions {
  /** Used for acks, retries and gauges. The consumer opens its own duplicate for blocking reads. */
  redis: Redis;
  /** Consumer group name, normally the service name. */
  group: string;
  streams: string[];
  handlers: Handlers;
  logger: Logger;
  consumer?: string;
  batchSize?: number;
  blockMs?: number;
  /** After this many failed deliveries an event goes to `dlq:<stream>`. */
  maxDeliveries?: number;
  /** Pending entries idle this long are retried. */
  retryIdleMs?: number;
  idempotencyTtlSeconds?: number;
}

type StreamEntry = [id: string, fields: string[]];

const tracer = trace.getTracer('@episodic/events');

/**
 * At-least-once consumer over Redis Streams consumer groups.
 * - Handlers must be idempotent; a Redis marker also skips events already handled.
 * - Failed events stay pending and are retried after `retryIdleMs`.
 * - After `maxDeliveries` attempts they move to a dead-letter stream and are acknowledged.
 */
export class EventConsumer {
  readonly #o: Required<Omit<ConsumerOptions, 'consumer'>> & { consumer: string };
  #running = false;
  #maintaining = false;
  #loop: Promise<void> | null = null;
  #timer: NodeJS.Timeout | null = null;
  #reader: Redis | null = null;

  constructor(opts: ConsumerOptions) {
    this.#o = {
      batchSize: 32,
      blockMs: 5000,
      maxDeliveries: 5,
      retryIdleMs: 30_000,
      idempotencyTtlSeconds: 7 * 24 * 3600,
      consumer: opts.consumer ?? `${opts.group}-${hostname()}-${process.pid}`,
      ...opts,
    } as Required<Omit<ConsumerOptions, 'consumer'>> & { consumer: string };
  }

  async start(): Promise<void> {
    for (const stream of this.#o.streams) {
      try {
        await this.#o.redis.xgroup('CREATE', stream, this.#o.group, '0', 'MKSTREAM');
      } catch (err) {
        if (!String(err).includes('BUSYGROUP')) throw err;
      }
    }
    // XREADGROUP BLOCK holds its connection, so reads get their own (uninstrumented) one.
    this.#reader = this.#o.redis.duplicate({ connectionName: `${this.#o.group}-reader` });
    this.#reader.on('error', () => undefined);
    this.#running = true;
    this.#loop = this.#run(this.#reader);
    this.#timer = setInterval(() => void this.#maintain(), Math.min(this.#o.retryIdleMs, 15_000));
    this.#timer.unref();
    this.#o.logger.info({ group: this.#o.group, streams: this.#o.streams }, 'event consumer started');
  }

  async stop(): Promise<void> {
    this.#running = false;
    if (this.#timer) clearInterval(this.#timer);
    // Unblock XREADGROUP at once by dropping the reader connection.
    this.#reader?.disconnect();
    await this.#loop?.catch(() => undefined);
  }

  async #run(reader: Redis): Promise<void> {
    const { group, consumer, streams, batchSize, blockMs } = this.#o;
    while (this.#running) {
      try {
        const res = (await reader.xreadgroup(
          'GROUP',
          group,
          consumer,
          'COUNT',
          batchSize,
          'BLOCK',
          blockMs,
          'STREAMS',
          ...streams,
          ...streams.map(() => '>'),
        )) as [string, StreamEntry[]][] | null;
        if (!res) continue;
        for (const [stream, entries] of res) {
          for (const entry of entries) await this.#handle(stream, entry);
        }
      } catch (err) {
        if (!this.#running) break;
        this.#o.logger.error({ err: String(err) }, 'event consumer read failed; retrying');
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }

  async #handle(stream: string, [id, fields]: StreamEntry): Promise<void> {
    const { redis, group, consumer, logger, handlers, idempotencyTtlSeconds } = this.#o;
    const raw = fields[fields.indexOf('event') + 1];
    const parsed = EventEnvelope.safeParse(raw ? JSON.parse(raw) : null);
    if (!parsed.success) {
      eventsConsumed.inc({ stream, type: 'unknown', consumer: group, outcome: 'invalid' });
      await redis.xack(stream, group, id);
      return;
    }
    const envelope = parsed.data;
    const type = envelope.type as EventType;
    const handler = handlers[type] as ((p: unknown, e: EventEnvelope) => Promise<void>) | undefined;
    if (!handler) {
      eventsConsumed.inc({ stream, type, consumer: group, outcome: 'ignored' });
      await redis.xack(stream, group, id);
      return;
    }
    const marker = `idem:${group}:${envelope.id}`;
    if (await redis.exists(marker)) {
      eventsConsumed.inc({ stream, type, consumer: group, outcome: 'duplicate' });
      await redis.xack(stream, group, id);
      return;
    }
    const payload = eventSchemas[type]?.safeParse(envelope.payload);
    if (!payload?.success) {
      eventsConsumed.inc({ stream, type, consumer: group, outcome: 'invalid' });
      logger.warn({ type, id }, 'event payload failed validation; acknowledging');
      await redis.xack(stream, group, id);
      return;
    }

    const parent = propagation.extract(context.active(), envelope.traceparent ? { traceparent: envelope.traceparent } : {});
    await context.with(parent, () =>
      tracer.startActiveSpan(`consume ${type}`, { kind: SpanKind.CONSUMER, attributes: { 'messaging.system': 'redis', 'messaging.destination.name': stream, 'messaging.consumer.group.name': group } }, async (span) => {
        const end = eventProcessing.startTimer({ type, consumer: group });
        let handled = false;
        try {
          await handler(payload.data, envelope);
          handled = true;
          end();
          await redis.multi().set(marker, '1', 'EX', idempotencyTtlSeconds).xack(stream, group, id).exec();
          eventsConsumed.inc({ stream, type, consumer: group, outcome: 'ok' });
          eventEndToEnd.observe({ type, consumer: group }, (Date.now() - Date.parse(envelope.occurredAt)) / 1000);
        } catch (err) {
          if (!handled) end();
          span.recordException(err as Error);
          span.setStatus({ code: SpanStatusCode.ERROR });
          eventsConsumed.inc({ stream, type, consumer: group, outcome: 'error' });
          logger.error({ type, id, consumer, err: err instanceof Error ? err.message : String(err) }, 'event handler failed; will retry');
        } finally {
          span.end();
        }
      }),
    );
  }

  /** Retry stuck entries, dead-letter poison ones, and refresh lag gauges. */
  async #maintain(): Promise<void> {
    if (this.#maintaining || !this.#running) return;
    this.#maintaining = true;
    try {
      await this.#maintainStreams();
    } finally {
      this.#maintaining = false;
    }
  }

  async #maintainStreams(): Promise<void> {
    const { redis, group, consumer, streams, retryIdleMs, maxDeliveries, logger } = this.#o;
    for (const stream of streams) {
      try {
        const pending = (await redis.xpending(stream, group, 'IDLE', retryIdleMs, '-', '+', 50)) as [
          string,
          string,
          number,
          number,
        ][];
        for (const [id, , , deliveries] of pending) {
          if (deliveries >= maxDeliveries) {
            const entries = (await redis.xrange(stream, id, id)) as StreamEntry[];
            const fields = entries[0]?.[1] ?? [];
            await redis
              .multi()
              .xadd(`dlq:${stream}`, 'MAXLEN', '~', '10000', '*', ...fields, 'group', group, 'deliveries', String(deliveries))
              .xack(stream, group, id)
              .exec();
            const type = (() => {
              try {
                return (JSON.parse(fields[fields.indexOf('event') + 1] ?? '{}') as { type?: string }).type ?? 'unknown';
              } catch {
                return 'unknown';
              }
            })();
            eventsConsumed.inc({ stream, type, consumer: group, outcome: 'dead_lettered' });
            logger.error({ stream, id, deliveries }, 'event dead-lettered');
            continue;
          }
          const claimed = (await redis.xclaim(stream, group, consumer, retryIdleMs, id)) as StreamEntry[];
          for (const entry of claimed) await this.#handle(stream, entry);
        }

        const groups = (await redis.xinfo('GROUPS', stream)) as unknown[][];
        for (const g of groups) {
          const info = Object.fromEntries(
            Array.from({ length: g.length / 2 }, (_, i) => [String(g[i * 2]), g[i * 2 + 1]]),
          ) as Record<string, unknown>;
          if (info.name !== group) continue;
          consumerLag.set({ stream, consumer: group }, Number(info.lag ?? 0));
          consumerPending.set({ stream, consumer: group }, Number(info.pending ?? 0));
        }
        dlqSize.set({ stream }, Number(await redis.xlen(`dlq:${stream}`)));
      } catch (err) {
        logger.warn({ stream, err: String(err) }, 'event maintenance failed');
      }
    }
  }
}
