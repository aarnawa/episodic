import {
  EventEnvelope,
  eventSchemas,
  streamOf,
  type EventPayload,
  type EventType,
  type LiveMessage,
} from '@episodic/contracts';
import { uuidv7, type Logger, type Redis } from '@episodic/service-kit';
import { context, propagation } from '@opentelemetry/api';
import { eventsPublished } from './metrics.ts';

export interface PublisherOptions {
  redis: Redis;
  producer: string;
  logger?: Logger;
  /** Approximate cap per stream; old entries are trimmed. */
  maxLen?: number;
}

/** Writes typed, validated events to Redis Streams, carrying the trace context. */
export class EventPublisher {
  readonly #redis: Redis;
  readonly #producer: string;
  readonly #maxLen: number;

  constructor(opts: PublisherOptions) {
    this.#redis = opts.redis;
    this.#producer = opts.producer;
    this.#maxLen = opts.maxLen ?? 100_000;
  }

  async publish<T extends EventType>(type: T, payload: EventPayload<T>): Promise<EventEnvelope> {
    const parsed = eventSchemas[type].parse(payload);
    const carrier: Record<string, string> = {};
    propagation.inject(context.active(), carrier);
    const envelope: EventEnvelope = EventEnvelope.parse({
      id: uuidv7(),
      type,
      version: 1,
      occurredAt: new Date().toISOString(),
      producer: this.#producer,
      ...(carrier.traceparent ? { traceparent: carrier.traceparent } : {}),
      payload: parsed,
    });
    const stream = streamOf(type);
    await this.#redis.xadd(stream, 'MAXLEN', '~', String(this.#maxLen), '*', 'event', JSON.stringify(envelope));
    eventsPublished.inc({ stream, type });
    return envelope;
  }

  /** Broadcast to every gateway pod for live delivery over SSE. Fire-and-forget. */
  async live(channel: string, message: LiveMessage): Promise<void> {
    await this.#redis.publish(channel, JSON.stringify(message)).catch(() => undefined);
  }
}
