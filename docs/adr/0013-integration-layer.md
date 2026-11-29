# ADR-0013: The integration layer (connector registry, runtime and safe fetching)

- **Status:** Accepted (2026-11-29). Extends ADR-0006 and ADR-0012.

## Context

Phase 0 had a connector contract (ADR-0006) but no real connectors: the Cloudflare and Docker connections only held demo data. The product now needs payments, analytics, calendars, AI providers, agents and self-hosted infrastructure, each with different authentication, rate limits and data shapes, and each able to fail without taking the others down. Provider URLs are user-supplied, so every request is an SSRF risk (threat model T10).

## Decision

1. **One registry of connector definitions** (`core/connector-registry.ts`, `core/connectors/*.ts`). A definition declares its provider id, category, auth kind (`api_key`, `token`, `basic`, `none`, `oauth2`), config and credential fields with Zod schemas, capabilities (`resources`, `health`, `metrics`, `activity`, `calendar`, `calendar_write`, `ai`), the provider permissions it needs, whether it may reach private networks, and a minimum sync interval. The Connections form, `command.yaml` validation (`pnpm command check`) and the docs all come from the same definition. `connection.provider` is free text validated against the registry, so adding a connector needs no migration.
2. **A connector only reports.** `sync(ctx)` returns typed output (resources, checks, incidents, metrics, activity, calendars, models, state). The runtime (`core/connector-runtime.ts`) applies each part **independently**: a failing part is recorded as `"<part>: <reason>"` on the connection and the other parts still apply. An empty list is applied only when the connector returned normally, so an outage never marks everything missing. Resources still go through `syncConnection` (upsert by external id, never delete, rules after sync).
3. **Scheduling** runs in the web process (`instrumentation.ts`), every enabled connection at its own interval (at least `COMMAND_SYNC_INTERVAL_MINUTES`, default 1), three at a time. A sync is claimed atomically on `connection.last_sync_attempt_at`, so two instances or a double click never run the same sync twice. **Sync now** uses the same claim. `COMMAND_SYNC_ENABLED=false` turns the scheduler off. Duration, last success and last error are stored per connection.
4. **Safe fetching** (`core/safe-fetch.ts`) is the only way connectors reach the network: resolve once and pin the address (no DNS rebinding), block cloud metadata, link-local, multicast and reserved ranges always, allow private and loopback addresses only for connectors that declare it and only when `COMMAND_ALLOW_PRIVATE_NETWORKS` isn't `false`; 20 s and 5 MB caps; at most three redirects, each re-checked, with credentials dropped on a cross-origin redirect; retries with backoff only for idempotent requests on 429/502/503/504, honoring `Retry-After`.
5. **Credentials**: encrypted with AES-256-GCM bound to the connection id (as before), decrypted only inside a sync, never selected into UI, REST or MCP payloads. Stored error messages keep only known, safe wordings (an unknown error is reduced to its type), have the connection's secret values replaced with `[redacted]`, and are capped at 300 characters. OAuth (Google, Microsoft) uses authorization code + PKCE with a hashed, single-use, ten-minute state bound to the person who started it; refresh tokens are stored encrypted and access tokens refreshed during syncs.
6. **Who may add what** stays as in ADR-0012: `connection:manage` in the owning organization, instance admins for instance-wide ones, never AI clients. A connection can be tied to a product so its metrics and activity land there.

## Consequences

- Twenty-three connectors ship in this form ([integrations.md](../integrations.md)); new ones are a single file plus tests.
- The scheduler is in-process. A deployment with several web replicas still syncs each connection once (the claim), but load isn't spread across replicas. A separate worker can call `runDueSyncs` later without changing connectors.
- Connectors were built against providers' documented APIs and tested with recorded responses; behavior against live accounts must be confirmed as people connect them.
