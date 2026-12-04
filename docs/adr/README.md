# Architecture decision records

Each record states one decision, why it was made, and what it costs. Status is "Accepted" unless a later record supersedes it.

| # | Decision |
|---|---|
| [0001](0001-microservices.md) | Six services plus a web app |
| [0002](0002-nextjs-app-router.md) | Next.js App Router for the web app |
| [0003](0003-postgres-schema-per-service.md) | One Postgres, one schema and role per service, Drizzle |
| [0004](0004-redis-streams-events.md) | Redis Streams for events, pub/sub plus SSE for live updates, BullMQ for jobs |
| [0005](0005-rest-openapi-contracts.md) | REST with zod contracts and generated OpenAPI behind a Fastify BFF |
| [0006](0006-internal-auth.md) | Sessions at the edge, short-lived internal JWTs between services |
| [0007](0007-ai-overviews.md) | AI overviews with Claude Sonnet 5.5, cited and spoiler-scoped |
| [0008](0008-validated-metrics.md) | Metrics are contracts: catalog, contract tests, rule tests, benchmarks |
| [0009](0009-kubernetes.md) | minikube and Helm locally, kind in CI |
| [0010](0010-tvmaze-catalog.md) | TVmaze as the catalog source |
| [0011](0011-node-type-stripping.md) | Run TypeScript directly on Node 24 |
