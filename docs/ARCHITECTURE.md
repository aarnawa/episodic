# Architecture

Episodic is six small services and a website. This page shows how they fit together and what
happens when parts fail. The reasons behind each choice are in the [decision records](adr/README.md).

## The parts

```mermaid
flowchart TB
  browser([Browser]) --> envoy[Envoy Gateway]
  envoy -->|pages| web["web<br/>Next.js"]
  envoy -->|/api| gateway
  web -->|same API, with the reader's cookie| gateway["gateway<br/>sessions · limits · page building · live updates"]

  gateway --> identity["identity<br/>accounts, follows"]
  gateway --> catalog["catalog<br/>shows, episodes, search"]
  gateway --> journal["journal<br/>logs, reviews, progress"]
  gateway --> discussion["discussion<br/>threads, posts, votes"]
  gateway --> insight["insight<br/>AI overviews"]

  catalog -.-> tvmaze[(TVmaze)]
  iworker["insight worker"] -.-> claude[(Claude)]
  insight --- iworker
  catalog --- cworker["catalog worker"]

  subgraph data [Data]
    pg[("Postgres<br/>one schema and role per service")]
    redis[("Redis<br/>sessions · cache · events · jobs · live")]
  end
  identity & catalog & journal & discussion & insight --> pg
  gateway & catalog & journal & discussion & insight --> redis
```

| Service | Owns | Scales on |
|---|---|---|
| **gateway** | Sessions, rate limits, page building, live streams, browser metrics | CPU (2 to 6 pods) |
| **identity** | Accounts, passwords, follows | fixed |
| **catalog** | Shows, seasons, episodes, search, rating totals, TVmaze sync | fixed |
| **journal** | Logs, ratings, reviews, progress, diary, activity feed | fixed |
| **discussion** | Threads, posts, votes, reports | CPU (2 to 5 pods) |
| **insight** | AI overviews, citations, the daily budget | API fixed; worker on queue length (1 to 4 pods) |
| **web** | Server-rendered pages. Holds no business rules | fixed (2 pods) |

Shared code lives in four packages:
- [`contracts`](../packages/contracts): zod schemas for every endpoint and event. They produce the OpenAPI specs, the typed clients and the validation, so the three can't drift apart.
- [`service-kit`](../packages/service-kit): server setup, config, metrics, tracing, caching, internal sign-in, health checks and shutdown.
- [`events`](../packages/events): the event bus.
- [`testkit`](../packages/testkit): throwaway Postgres and Redis for tests.

## Opening an episode page

The browser makes one call. The gateway asks the services in parallel, and each call has its own
time limit.

```mermaid
sequenceDiagram
  participant B as Browser
  participant W as web
  participant G as gateway
  participant S as catalog, discussion, insight, journal
  B->>W: GET /shows/…/5/14
  W->>G: GET /v1/pages/episode/…
  G->>S: the episode
  par at once, 1.5 s limit each
    G->>S: season, thread, overview, progress, your logs
  end
  S-->>G: whatever arrived in time
  G-->>W: page, plus "degraded": […]
  W-->>B: HTML
```

A part that fails is left out and named in `degraded`; the page says what's missing and still
works. Only a missing show or episode is an error. `gateway_page_degraded_total` counts every case.

## Posting, live updates and the AI overview

```mermaid
sequenceDiagram
  participant A as Writer
  participant G as gateway
  participant D as discussion
  participant R as Redis
  participant O as Other readers
  participant I as insight worker
  A->>G: POST …/posts
  G->>D: create
  D->>D: save to Postgres
  D->>R: event stream: post.created
  D->>R: pub/sub: live message
  D-->>A: 201, shown at once
  R-->>G: live message (every gateway pod)
  G-->>O: SSE: "Show 1 new post"
  R-->>I: post.created
  I->>I: enough new posts? queue a job
  I->>I: write, check citations, save
  I->>R: overview.updated
  R-->>G: live message
  G-->>O: the overview refreshes in place
```

- **Events** are delivered at least once. Handlers can safely see one twice. After five failed tries an event goes to a dead-letter stream, which raises an alert.
- **Live messages** are best effort. Missing one costs a refresh, never data.
- **Traces** follow a request across HTTP calls and through the event bus, so one trace runs from a click to the overview it caused.

## Keeping spoilers hidden

Everything depends on one number per reader and show: the last episode they've watched.

1. The gateway compares it with the page's episode and returns `spoiler.locked`.
2. A locked page doesn't fetch the posts at all. There is nothing in the HTML to find.
3. Later episodes' titles are hidden too.
4. Show overviews are written once per season, covering everything *through* that season. A reader gets the one for the last season they finished.
5. An overview may cite only posts inside its own scope. This is checked before it is saved.

## AI overviews

| Step | What happens |
|---|---|
| When | After max(10, 20%) new posts, or any new post once an overview is 12 hours old |
| Input | At most 400 posts, ranked by votes, replies, length and age, mixed across threads |
| Safety | Posts are marked as data, never instructions. Structured output; refusals handled |
| Checks | Every cited post must exist and be in scope. Below 95% valid: retried once, then rejected |
| Cost | Counted per overview; a daily limit in Redis ($2 by default) |
| No key | The free Preview writer quotes posts instead, and is labelled "Preview" |

Quality is scored on discussions with known answers: [AI_EVAL.md](AI_EVAL.md).

## Security

- **Sign-in:** an opaque id in an `HttpOnly`, `SameSite=Lax` cookie; the session is in Redis under a hash of that id. Passwords use Argon2id.
- **Between services:** a 60-second signed token per user. A service refuses anything without one.
- **Writes** from an unknown site are refused by their `Origin`.
- **Posts** are cleaned on the server. Pages carry a strict content security policy with a fresh nonce each time.
- **Database:** each service has its own role and can read only its own schema.
- **Network:** everything is denied by default; each pod lists what it may reach.
- **Containers:** non-root, read-only disk, no Linux capabilities.

## Kubernetes

One [Helm chart](../deploy/helm/episodic) deploys everything. Add-ons are optional: without KEDA,
Prometheus or Gateway API installed, the chart skips those objects and still works.

```mermaid
flowchart LR
  subgraph add [Add-ons]
    eg[Envoy Gateway]
    prom[Prometheus + Grafana]
    keda[KEDA]
  end
  subgraph ns [namespace episodic]
    direction LR
    w[web ×2] --> g[gateway ×2–6]
    g --> s[5 services]
    s --> d[(Postgres, Redis)]
    wk[2 workers] --> d
  end
  eg --> w & g
  prom -. scrapes .-> g & s & wk
  keda -. queue length .-> wk
```

Each service migrates its own schema in an init container, holding a database lock so replicas
take turns. `make verify` checks a running cluster from the outside: routing, live updates, an
overview, metrics, autoscalers, network rules, and that the page survives losing a service.

## Knowing it works

| Question | Answered by |
|---|---|
| Does the code do what it says? | `pnpm test`: unit tests, plus real Postgres and Redis |
| Do people's journeys work in a browser? | `pnpm e2e`: sign up, log, post, live, spoilers, accessibility |
| Is it fast enough? | `pnpm bench` → [BENCHMARKS.md](BENCHMARKS.md); `pnpm budgets` for page speed |
| Are the metrics true? | `pnpm monitoring:check` and `:test` → [METRICS.md](METRICS.md) |
| Are the overviews any good? | `pnpm ai-eval` → [AI_EVAL.md](AI_EVAL.md) |
| Does it run on Kubernetes? | `make verify`, and CI on kind |
