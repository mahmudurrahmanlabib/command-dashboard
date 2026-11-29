# ADR-0006: AI organizes, connectors sync, rules keep it organized

- **Status:** Accepted (Phase 0)
- **Date:** 2026-11-05
- **Amended by:** ADR-0013 (2026-11-29): connectors now come from a registry of definitions with a runtime that applies resources, health, metrics, activity, calendars and models independently, a scheduler, and a safe fetcher. The rules and "connectors report facts, never ownership" principles below are unchanged.

## Context

If the AI were the only integrator, Command would update only when the user talks to it, and dashboards would go stale again. AI is good at judgment (what belongs where) and bad at running on a schedule. Facts the AI writes, such as URLs or expiry dates, can be wrong.

## Decision

| Layer | Does | Never does |
|---|---|---|
| Native connectors (Cloudflare, Docker in P0) | Report facts: existence, status, stable external ids, provider metadata | Decide which organization or product something belongs to |
| The user's AI, through MCP | Make judgment calls: classify, name, group, design dashboards, **write rules** | State facts it can't source (AI-registered resources are labeled `source: ai`) |
| Command | Store everything, approve, enforce permissions, audit, run rules | Call an AI by itself |

- **Rules** (`core/rules.ts`) are the AI's durable output. Example: "resources from connection X where `cloudflare.accountId = Y` go to org O / product P".
  - Rules match only stable provider facts: `cloudflare.accountId`, `cloudflare.accountName`, `docker.host`, `docker.composeProject`, `docker.image` and `docker.labels.<name>`. They can't match display names or URLs. This enforces PRD 8.3's "not solely on naming similarity".
  - They are proposed in change sets, approved by a human, and run deterministically after every sync. Whatever no rule matches lands in **Unassigned** for the next AI pass.
- **Connector contract** (`core/connectors.ts`): each connector declares its config and secret schemas, required permissions, resource types, minimum sync interval and whether it can filter per resource. It must provide `validateConnection` and `listResources`.
- **`syncConnection`** handles the rest:
  - It upserts by external id, so a rename keeps the same resource and its assignment.
  - It marks vanished resources missing and restores them when they reappear.
  - It cleans every provider string: strips control characters, caps lengths and drops URLs that aren't http(s).
  - It runs rules, and records an audit event.
- Credentials are encrypted with AES-256-GCM (`core/crypto.ts`). The key comes from `COMMAND_ENCRYPTION_KEY`, the connection id is bound in as additional authenticated data, and the ciphertext format is versioned. There is no fallback key. Homarr's CBC with an all-zeros fallback was explicitly not reused.

## Consequences

- The Cloudflare and Docker connector implementations are the first P0 build items after Phase 0. The sync engine, rules and tests already exist.
- The demo seed includes two fake shared connections (Cloudflare and Docker, all hosts under `.test`) with 16 unassigned resources, one of which tries prompt injection. This makes the full AI flow testable on a fresh install.
