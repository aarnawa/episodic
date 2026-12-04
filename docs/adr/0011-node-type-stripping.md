# 0011. Run TypeScript directly on Node 24

Status: Accepted

## Decision
Services run `.ts` files directly with Node 24's built-in type stripping. There is no build step for services: `tsc --noEmit` checks types, Node runs the sources. The compiler settings that keep this safe are `erasableSyntaxOnly` (no enums, no parameter properties) and explicit `.ts` import extensions.

## Consequences
- Faster dev loop and identical code in dev and in the container.
- Some syntax (enums, namespaces with values) is off limits; we use `as const` objects and zod enums instead.
