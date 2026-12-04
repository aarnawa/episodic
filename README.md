# Episodic

A social diary and forum for TV, one episode at a time. Rate what you watched, talk about it in
that episode's thread, and never see past where you are.

- **Every episode has its own thread**, rating chart and live updates.
- **Spoilers stay face down.** Anything past the last episode you logged isn't just blurred. It isn't in the page.
- **AI overviews** sum up what people think of an episode or show. Every claim links to the posts it came from.
- **A diary** of what you watched, with ratings, reviews and people to follow.

It is a portfolio project in TypeScript and Node.js: six services, a Next.js website, Docker,
Kubernetes, and metrics that anyone can check.

## Run it

You need Docker. This starts everything in containers:

```bash
docker compose -f deploy/compose/docker-compose.yml --profile app up -d --build
```

Then add demo people, shows and discussions. This needs Node 24.11 or newer and `pnpm`, and takes a few minutes:

```bash
pnpm install
```

```bash
pnpm seed
```

Open http://localhost:3000.

Overviews come from a free writer labelled "Preview". To have Claude write them, set
`ANTHROPIC_API_KEY` in your shell before starting. Spending stops at $2 a day; change that with
`AI_DAILY_BUDGET_USD`.

## Work on it

Postgres and Redis run in Docker; the app runs on your machine and reloads as you edit.

```bash
cp .env.example .env
```

```bash
pnpm dev:deps
```

```bash
pnpm migrate
```

```bash
pnpm dev
```

## Check it

| Command | What it checks |
|---|---|
| `pnpm test` | Unit tests, and integration tests against real Postgres and Redis (needs Docker) |
| `pnpm lint` and `pnpm typecheck` | Code style and types |
| `pnpm e2e` | Real browser: accounts, logging, live threads, spoilers, accessibility |
| `pnpm budgets` | Page speed limits, with Lighthouse |
| `pnpm bench` | Load tests. Rewrites [docs/BENCHMARKS.md](docs/BENCHMARKS.md) |
| `pnpm ai-eval` | How good the overviews are. Rewrites [docs/AI_EVAL.md](docs/AI_EVAL.md) |
| `pnpm monitoring:check` and `pnpm monitoring:test` | Metrics match their catalog; alerts fire when they should |
| `make chart-check` | The Helm chart is valid |

`pnpm e2e` and `pnpm budgets` need the app running with demo data. They use http://localhost:3000
unless `E2E_BASE_URL` says otherwise.

## Run it on Kubernetes

You need minikube, Helm and kubectl. Everything goes into a minikube profile named `episodic`, and
your current kubectl context is put back afterwards.

```bash
make cluster-up images deploy seed
```

```bash
make open
```

Then open http://localhost:8080. `make verify` checks the whole cluster, `make grafana` opens the
dashboards, and `make help` lists the rest. Pass a Claude key with `make ai-secret`; it never goes
into git or Helm values.

## How it's built

| Part | Built with |
|---|---|
| Website | Next.js (App Router), React, Tailwind |
| Services | Node.js 24 running TypeScript directly, Fastify, zod |
| Data | Postgres with Drizzle, one schema and role per service |
| Events, jobs, live | Redis Streams, BullMQ, Server-Sent Events |
| AI | Claude Sonnet 5.5, with citations checked before anything is saved |
| Running it | Docker, Helm, Envoy Gateway, KEDA |
| Watching it | Prometheus, Grafana, OpenTelemetry, SLO alerts |

```
apps/web        the website
services/       gateway, identity, catalog, journal, discussion, insight
packages/       contracts, service-kit, events, testkit
deploy/         Docker, compose, Helm chart, monitoring
bench/ e2e/     load tests, AI evaluation, browser tests
docs/           everything below
```

## Read more

- [Architecture](docs/ARCHITECTURE.md): how the parts fit, and what happens when one fails
- [Decisions](docs/adr/README.md): what was chosen, why, and what it costs
- [Metrics](docs/METRICS.md) and [runbooks](docs/RUNBOOKS.md): what is measured, and what to do about alerts
- [Benchmarks](docs/BENCHMARKS.md): measured results, and how to repeat them
- [Design](DESIGN.md) and [product](PRODUCT.md): how it looks, and who it's for

Show data comes from [TVmaze](https://www.tvmaze.com) under
[CC BY-SA](https://creativecommons.org/licenses/by-sa/4.0/). The people and posts in the demo are made up.
