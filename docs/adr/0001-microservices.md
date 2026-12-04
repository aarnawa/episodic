# 0001. Six services plus a web app

Status: Accepted

## Context
Episodic is a portfolio project meant to show distributed-systems practice: independent deploys, failure isolation, scaling one hot path without the rest, and observability across process boundaries. The domain splits cleanly: who people are, what shows exist, what each person watched, what people said, and what the AI made of it.

## Decision
- `gateway`: the only public API. Sessions, rate limits, page aggregation, SSE fan-out, RUM intake.
- `identity`: accounts, credentials, follows.
- `catalog`: shows, seasons, episodes, search, TVmaze sync, rating aggregates.
- `journal`: logs, ratings, reviews, progress, diary, activity feed.
- `discussion`: threads, posts, votes, moderation.
- `insight`: AI overviews (an API and a BullMQ worker).
- `web`: Next.js, talks only to the gateway.

## Consequences
- Each service owns its data; nothing reads another service's tables.
- A failure in one service degrades a page section, not the page (see `partial()` in `service-kit/client.ts`).
- More moving parts than a monolith: we pay for it with shared tooling (`service-kit`, `contracts`, `events`) so each service stays small.
