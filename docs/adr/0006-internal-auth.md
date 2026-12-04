# 0006. Sessions at the edge, short-lived internal JWTs between services

Status: Accepted

## Decision
- Browsers hold an opaque session id in an `httpOnly`, `SameSite=Lax`, `Secure` (in production) cookie. Sessions live in Redis.
- Passwords are hashed with Argon2id (19 MiB, 2 iterations). Unknown emails still run a hash check so timing does not reveal accounts.
- For each upstream call the gateway signs a 60-second HS256 JWT with the caller service and the user's id, handle and role. Every service rejects requests without a valid token, except `/livez`, `/readyz`, `/metrics` and `/openapi.json`. NetworkPolicies also restrict who can connect.

## Consequences
- Services never see cookies or passwords (identity only sees the password at registration and login).
- Rotating the shared secret is a coordinated deploy; acceptable for this scale.
