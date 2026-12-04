# 0010. TVmaze as the catalog source

Status: Accepted

## Decision
Shows, seasons and episodes come from the TVmaze API (no key needed). Data is licensed CC BY-SA, so the footer credits TVmaze. The fetcher sits behind a `CatalogProvider` interface, rate-limits itself under TVmaze's limit, and runs in the catalog worker. Search hits the local database first and imports from TVmaze on demand.

## Consequences
- The app works offline from the seeded catalog; only new shows need the network.
- Another source (TMDB) can be added by implementing the provider interface.
