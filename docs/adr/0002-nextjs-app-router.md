# 0002. Next.js App Router for the web app

Status: Accepted

## Context
Show and episode pages must be fast on first load, readable without JavaScript, and indexable. Discussion needs rich client interaction: live replies, optimistic posts, keyboard navigation.

## Decision
Next.js App Router with React Server Components. Pages render on the server from one gateway page call each, stream in, and hydrate only the interactive islands (composer, votes, live pill, rating widget). Output is `standalone` for a small container image.

## Consequences
- The web app holds no business logic; it formats what the gateway returns.
- Server components call the gateway over the cluster network with the user's session cookie forwarded.
