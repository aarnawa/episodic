import { counter, gauge, histogram } from '@episodic/service-kit';

export const eventsPublished = counter({
  name: 'events_published_total',
  help: 'Events written to a stream, by stream and type',
  labelNames: ['stream', 'type'] as const,
});

export const eventsConsumed = counter({
  name: 'events_consumed_total',
  help: 'Events handled by a consumer group, by outcome (ok, duplicate, error, invalid, dead_lettered, ignored)',
  labelNames: ['stream', 'type', 'consumer', 'outcome'] as const,
});

export const eventProcessing = histogram({
  name: 'event_processing_duration_seconds',
  help: 'Time a handler spent on one event',
  labelNames: ['type', 'consumer'] as const,
});

export const eventEndToEnd = histogram({
  name: 'event_delivery_lag_seconds',
  help: 'Time from an event being published to a consumer finishing it',
  labelNames: ['type', 'consumer'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60],
});

export const consumerLag = gauge({
  name: 'event_consumer_lag',
  help: 'Entries in a stream not yet delivered to a consumer group',
  labelNames: ['stream', 'consumer'] as const,
});

export const consumerPending = gauge({
  name: 'event_consumer_pending',
  help: 'Entries delivered to a consumer group but not yet acknowledged',
  labelNames: ['stream', 'consumer'] as const,
});

export const dlqSize = gauge({
  name: 'event_dlq_size',
  help: 'Entries parked in a dead-letter stream after too many failed deliveries',
  labelNames: ['stream'] as const,
});
