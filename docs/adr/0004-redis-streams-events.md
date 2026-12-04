# 0004. Redis Streams for events, pub/sub plus SSE for live updates, BullMQ for jobs

Status: Accepted

## Context
Services react to each other (a log updates rating aggregates; a post moves the AI overview counter) and browsers need replies within a second. Redis is already needed for sessions, caching and jobs.

## Decision
- **Events:** one stream per producing service (`ev:identity`, `ev:catalog`, ...). Consumers use consumer groups, so delivery is at-least-once. Handlers are idempotent and a Redis marker skips repeats. Failures retry after an idle timeout; after 5 deliveries the entry moves to `dlq:<stream>`. Envelopes carry the W3C `traceparent`, so traces cross the bus.
- **Live:** producers also `PUBLISH` small messages on `live:thread:<id>` and `live:overview:<showId>`. Every gateway pod subscribes and writes to its SSE clients.
- **Jobs:** BullMQ queues for TVmaze sync and overview generation, with job ids for de-duplication.

## Consequences
- No extra broker to run. Redis must run with `noeviction` and AOF so streams are not lost.
- Lag, pending, DLQ size and end-to-end delivery time are exported as metrics and alerted on.
