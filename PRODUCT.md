# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Next.js App Router (TypeScript) for the web app. Node.js/TypeScript microservices behind a Fastify gateway (identity, catalog, journal, discussion, insight). Postgres (Drizzle), Redis (BullMQ jobs, Streams events, pub/sub), SSE for live updates. Docker images, Helm chart on minikube, GitHub Actions CI. Chosen by the user; see `docs/adr/`.

## Users

Weekly TV viewers who open Episodic right after an episode airs. They just finished tonight's episode and want to react, rate it, read what others thought and trade theories while it is fresh. A meaningful share of them are a week or two behind, so they arrive carrying the fear of spoilers.

## Product Purpose

Episodic is a social diary and discussion forum for TV, organized by episode. People log and rate what they watched, keep a diary, follow friends, and talk in a thread that exists for every episode. An AI overview sums up what the community thinks of a show, season or episode, with every claim linked to the posts it came from.

Success means a viewer can finish an episode, open Episodic, and within seconds rate it, see the live conversation, and understand the room's take, without ever seeing something from an episode they have not watched.

## Positioning

The unit is the episode, not the show. Every episode has its own live thread, rating distribution and overview, and the whole product is spoiler-aware by your own watch progress: threads, overviews and show-level consensus are scoped to where you are. The AI overview is grounded and cited, never a vague vibe summary.

## Operating Context

- Usage peaks in the hours after an episode airs, often on a phone, often with the TV still on.
- Viewers move between "log and rate", "read the thread", and "reply" within one sitting.
- Show and episode data come from the TVmaze API (CC BY-SA, attribution required).
- AI overviews are written by Claude Sonnet 5.5 when an API key is configured; otherwise a deterministic preview generator labelled "Preview" is used.

## Capabilities and Constraints

- Log an episode: watched date, half-star rating, like, review, rewatch.
- Per-episode discussion threads with nested replies (two levels), votes, inline spoiler tags `||…||`, live updates.
- Spoiler shield driven by per-show watch progress.
- AI overview per episode, per season and per show (cumulative through a season), with citations to source posts.
- Diary, profile stats, follows, activity feed, search with on-demand import.
- Portfolio / learning project: no legal pages, email verification or full moderation tooling. Basic report, author delete and admin hide exist.

## Brand Commitments

- Name: Episodic (working name).
- Voice: a lively fan forum. Warm, quick and excited about TV, but never cutesy, never marketing copy. Reactions and theories are welcome.
- Must not borrow another product's identity: Letterboxd informs the interaction model (log, rate, review, diary), not the look.

## Evidence on Hand

- No real users, testimonials or usage data exist. Seed content is clearly fictional users and synthetic posts, and must never be presented as real community activity outside the demo.
- No benchmark numbers exist until `make bench` produces them; never quote performance figures that the benchmark report does not contain.

## Product Principles

1. The episode is the unit. Every surface answers "what did people think of this episode?" quickly.
2. Spoilers are a trust contract. Nothing beyond your progress shows by accident; revealing is always a deliberate act.
3. Tonight first. The fresh episode and its live conversation outrank archives and evergreen content.
4. Show the receipts. AI summaries cite the posts they rest on, and say how much they are based on.
5. Fast in the moment. Rating and replying take seconds, one-handed, on a phone.

## Accessibility & Inclusion

WCAG 2.2 AA. Full keyboard use (rating, thread navigation, composer), visible focus, `prefers-reduced-motion` respected, rating colour scales safe for colour-blind users and never the only signal.
