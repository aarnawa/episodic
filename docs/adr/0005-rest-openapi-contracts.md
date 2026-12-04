# 0005. REST with zod contracts and generated OpenAPI behind a Fastify BFF

Status: Accepted

## Context
Six services and a web app need to agree on request and response shapes, and drift must be caught before it ships.

## Decision
Every endpoint is declared once in `packages/contracts` with `defineRoute({ method, path, auth, params, query, body, response })`. The same object:
- registers the Fastify route and validates input and output (`route(app, spec, handler)`),
- types the caller (`ServiceClient.call(spec, args)`),
- generates `services/<name>/openapi.json` (`scripts/write-openapi.ts`; CI fails if it is stale).

Errors are `application/problem+json` (RFC 9457) everywhere.

## Consequences
- A breaking change shows up as a type error in every caller, and as an OpenAPI diff in review.
- Responses that do not match their contract fail loudly with a 500 and a log line, instead of leaking fields.
