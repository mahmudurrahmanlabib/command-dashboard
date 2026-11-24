# Plan 026: (Design and prototype) Command's own uptime checker, retention and expiry alerts

> **Executor instructions**: Read `plans/EXECUTOR.md` first. This plan produces a **design document and one
> prototype module that nothing calls**, not a working checker. Follow it step by step and run every
> verification. If anything in "STOP conditions" occurs, stop and report; do not improvise. When done, update
> this plan's row in `plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 4ed936b..HEAD -- packages/core/src/health.ts packages/core/src/home.ts packages/core/src/connector-runtime.ts packages/db/src/schema/command.ts docs/adr/0008-health.md docs/security/threat-model.md`
> Plan 016 rewrote some health queries and plan 023 created `connector-runtime.ts`. Read `health.ts`, `home.ts`
> and `connector-runtime.ts` as they are on your branch, and describe what is there, not what this plan quotes.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: LOW (a document, and a module with no caller)
- **Depends on**: plans/023-*.md
- **Category**: direction
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

PRD v1.2 makes health the product: for every organization, "What is the latest uptime?" and "How many days
until each domain expires?". The tables, the read models and the charts exist, but only the demo seed writes to
them. A real checker has three hard parts that should be decided before anyone builds it: it makes Command
fetch addresses it was merely told about (the server-side request forgery risk the threat model flags), it
writes rows forever (ADR-0008 says a retention job is required first), and it has to tell someone when
something is wrong without the email system this project decided not to have. This plan settles those on
paper and proves the riskiest piece, the safe fetcher, in isolation.

## Current state

- **Where checks are stored** (`packages/db/src/schema/command.ts:235-278`):
  ```ts
  export const uptimeCheck = pgTable("uptime_check", {
    id, resourceId (→ resource, on delete cascade), checkedAt, ok: boolean, latencyMs, statusCode,
    /** "command", or the connection that reported it. */
    source: text("source").notNull().default("command"),
  }, (t) => [index("uptime_check_resource_at_idx").on(t.resourceId, t.checkedAt)]);

  export const incident = pgTable("incident", {
    id, resourceId, title /* provider text, untrusted */, severity ("critical"|"warning"|"info"),
    status ("open"|"resolved"), source default "command", externalId, startedAt, resolvedAt,
  }, (t) => [index("incident_resource_idx").on(t.resourceId), index("incident_open_idx").on(t.status, t.startedAt)]);
  ```
  One row per check. Id kinds `uptimeCheck` (`chk_`) and `incident` (`inc_`) exist in `packages/db/src/ids.ts`.
- **The only writer** is `apps/web/scripts/seed-demo.ts` (30 days of checks at 30-minute spacing).
- **Who reads `uptime_check`** at `4ed936b` (re-read on your branch):
  - `getUptime` in `packages/core/src/health.ts`: three queries over the selected window (per-resource totals,
    the latest check per resource with `DISTINCT ON`, and a per-day series).
  - `getOrgHealthRollup` in `packages/core/src/home.ts`: the same window grouped by organization, for Home and
    the Dashboards list.
  - `getResourceHealthContext` in `packages/core/src/home.ts`: two passes over a fixed 90-day window, one with
    a correlated subquery per failing row.
  Home renders the first three together; every `uptime` dashboard widget calls `getUptime` again.
- **Resources have** `url` (nullable; `syncConnection` keeps only `http:`/`https:` URLs), `type`, `status`
  (`active` | `missing`), `expiresAt`, `connectionId`.
- **The scheduler** (plan 023, `packages/core/src/connector-runtime.ts`): `startSyncScheduler` ticks every 60
  seconds inside the web process; `runDueSyncs` claims due connections one at a time with an atomic update on
  `connection.last_sync_attempt_at`. No Redis and no worker container (ADR-0001).
- **The fetcher the threat model points at.** `apps/web/src/lib/auth-plugins.ts` imports
  `fetchClientMetadataResource` from `@better-auth/cimd/node`. Its source
  (`node_modules/.pnpm/@better-auth+cimd@1.7.17_*/node_modules/@better-auth/cimd/dist/node.mjs`, 82 lines)
  resolves the hostname once with `dns.lookup(…, { all: true })`, refuses unless **every** answer is publicly
  routable, pins the connection to the validated address through the request's `lookup` option while keeping
  the original hostname for the Host header, TLS server name and certificate check, and never follows
  redirects. It is HTTPS-only and GET/HEAD-only. `packages/core` cannot use it: core depends only on
  `@command/db`, `drizzle-orm`, `yaml` and `zod` (`packages/core/package.json`) and must not depend on the web
  app or on Better Auth. Read that file for the technique; do not import it.
- **The other outbound fetch**: `fetchWithLimit` in `apps/web/src/lib/icon-search.ts`: fixed host,
  `redirect: "error"`, a timeout and a size cap. No address checks, because the host is a constant.

**Text the design must quote and answer** (copy these lines into the document):

- ADR-0008: "`uptime_check` grows linearly (one row per check). A retention job (e.g. 90 days raw, daily
  rollups after) is needed before real checking ships."
- ADR-0008: "The charts are only as current as their sources."
- Threat model T10: "**SSRF via user-supplied URLs (I)** | Phase 0 never fetches resource URLs server-side. …
  **Open:** the P1 status-check integration must use the same resolve-once, block-private-ranges fetcher as CIMD."
- ADR-0007: "There is no in-app password reset." and deploy guide: no SMTP is configured anywhere. Alerts
  cannot assume email.
- ADR-0006: Command never does "Call an AI by itself". Alerts are plain facts, not AI summaries.
- PRD v1.2: "Sources: … monitor connectors and Command's own checker report uptime and incidents."

## Deliverable 1: `docs/design/uptime-checker.md`

Use exactly these headings (they are checked by `grep`):

- `## Decisions needed` — the questions for the owner (alert delivery, D5; check frequency; whether private
  addresses may ever be checked), each with the recommendation in one sentence.
- `## What gets checked` — active resources with an `http(s)` `url`; which resource types; resources with no
  URL are not checked; how an operator or editor opts a resource or a whole connection out, and where that
  switch would live (a column, or connection `config`): propose, do not build.
- `## What a check is` — one GET (or HEAD with a GET fallback), the timeout, what counts as up (state the
  status-code rule), no body stored, the size cap, the `User-Agent`, and that redirects are not followed
  (a redirect is recorded as its status).
- `## Safe fetching` — the rules the prototype implements (below), why a private address is refused even
  though the operator's own services may live on one, and what an operator who wants internal checks would do
  instead (a monitor connector that runs inside that network).
- `## Scheduling` — how checks ride plan 023's tick: how due resources are picked, the concurrency limit, the
  per-host politeness limit, what happens when a tick overruns, and how two server processes avoid checking
  the same resource twice (describe the claim; name the column it would need).
- `## Write volume` — a table of rows per day and per 90 days at 100, 500 and 2000 checked resources, for a
  5-minute and a 1-minute interval (rows per day = resources × 1440 ÷ interval in minutes), with an estimated
  size on disk and how you estimated it.
- `## What the reads cost at that volume` — for each function that reads `uptime_check` on your branch
  (name the file and function), what it scans per page load at the volumes above, using the index that exists.
  Say plainly that this is reasoning from the query text, not a measurement, unless you measured it.
- `## Retention and rollups` — proposed DDL **in the document only**: a daily rollup table (resource, day,
  checks, up, average latency), how long raw rows are kept, the job that rolls up and deletes (riding the same
  tick, in bounded batches), and which read functions would switch to the rollup.
- `## Incidents` — how consecutive failed checks open an incident (how many, to avoid flapping), how a success
  resolves it, the title text Command writes for its own incidents, and how these coexist with incidents from
  a monitor connector (`source`, `externalId`).
- `## Alerts` — which events alert: a domain expiring within N days (and at which day counts, so it does not
  repeat daily), a resource down (when the incident opens and when it resolves), a connection whose sync is
  failing. Delivery options compared: an outgoing webhook, an ntfy-style push topic, email. Recommendation
  per D5: an outgoing webhook first. Where the target is configured (`command.yaml`, per organization or per
  instance), the payload (facts and ids only, no secrets, provider text marked as untrusted), retries, and
  that the webhook call itself goes through the safe fetcher.
- `## Build order` — the follow-up plans this design implies, smallest first, each one sentence.
- `## Not decided here` — anything you could not settle from the repository.

## Deliverable 2: `packages/core/src/safe-fetch.ts`, with no caller

A small module that fetches a URL an untrusted party supplied without letting it reach inside the network
Command runs in.

```ts
export class UnsafeTargetError extends Error {}
export type SafeFetchResult = { status: number; headers: Record<string, string>; body: Buffer; address: string; elapsedMs: number };
export type SafeFetchDeps = {
  lookup?: (hostname: string) => Promise<{ address: string; family: 4 | 6 }[]>;
  request?: (url: URL, pinned: { address: string; family: 4 | 6 }, init: { method: "GET" | "HEAD"; headers: Record<string, string>; signal: AbortSignal }) => Promise<{ status: number; headers: Record<string, string>; body: AsyncIterable<Uint8Array> }>;
};
export function isPublicAddress(address: string): boolean
export function createSafeFetch(deps?: SafeFetchDeps): (url: string, opts?: { method?: "GET" | "HEAD"; timeoutMs?: number; maxBytes?: number; signal?: AbortSignal }) => Promise<SafeFetchResult>
```

Rules:

1. Only `http:` and `https:`. No credentials in the URL. Default ports only unless the caller allows others
   (leave a comment; the design document decides).
2. Resolve the hostname **once**. If the host is already an IP literal, check it directly.
3. Refuse unless **every** resolved address is public. `isPublicAddress` returns false for every range in the
   IANA IPv4 and IPv6 Special-Purpose Address Registries (RFC 6890) that is not globally reachable, including:
   "this network" and unspecified, loopback (RFC 1122, RFC 4291), private use (RFC 1918), shared address space
   (RFC 6598), link-local (RFC 3927, RFC 4291), unique local (RFC 4193), documentation (RFC 5737, RFC 3849),
   benchmarking (RFC 2544), multicast, reserved and broadcast. An IPv4-mapped or otherwise IPv4-embedding IPv6
   address is judged by the IPv4 address inside it. Take the authoritative list from the registries, and name
   each range in a comment beside its entry.
4. Connect to the validated address, keeping the original hostname for the Host header and, for HTTPS, the
   TLS server name and certificate check. The default `request` uses `node:http` / `node:https` with a
   `lookup` option that returns only the pinned address (the technique in the CIMD file named above).
5. Never follow a redirect. A 3xx is returned to the caller as its status.
6. A timeout (default 10 seconds) covering resolution and the response, and a body cap (default 64 KB):
   stop reading and return what was read, marked by `body.length === maxBytes`.
7. A refusal throws `UnsafeTargetError` with a message that names the reason but not the resolved address.

Header comment: `Prototype for docs/design/uptime-checker.md. Nothing calls this yet.` Do not export it from
`packages/core/src/index.ts`.

## Commands you will need

| Purpose | Command | Expected |
|---|---|---|
| Typecheck | `pnpm typecheck` | exit 0 |
| This plan's tests | `pnpm --filter @command/core exec vitest run test/safe-fetch.test.ts` | all pass |
| All tests | `pnpm test` | all pass |

## Scope

**In scope**
- `docs/design/uptime-checker.md` (create)
- `packages/core/src/safe-fetch.ts` (create)
- `packages/core/test/safe-fetch.test.ts` (create)

**Out of scope**
- `packages/db/`: **no migration**, no schema edit. Proposed tables and columns live in the document.
- `packages/core/src/health.ts`, `home.ts`, `connector-runtime.ts`, `index.ts`: nothing calls the prototype.
- Any new dependency. Node's built-in modules only.
- `docs/security/threat-model.md` and ADR-0008: they are updated when the checker is built.
- Sending any alert, and any SMTP code.

## Git workflow

Branch `improve/026-uptime-checker-design` from `improve/integration`. Two commits are enough:
`Design for Command's uptime checker, retention and alerts` and
`Prototype: a fetcher that refuses addresses inside the network (no caller yet)`. Never push.

## Steps

### Step 1: Read what exists on your branch

Read `health.ts`, `home.ts`, `connector-runtime.ts`, the two tables, and the CIMD file. List every function
that reads `uptime_check` or `incident` (`grep -n "uptimeCheck\|schema.incident" packages/core/src/*.ts`).

**Verify**: your list covers every line that grep prints.

### Step 2: Write the design document

Write `docs/design/uptime-checker.md` with the headings above, in plain sentences, for the owner. Quote the
lines listed under "Text the design must quote and answer". Compute the volume table; show the formula.

**Verify**:
`for h in "Decisions needed" "What gets checked" "What a check is" "Safe fetching" "Scheduling" "Write volume" "What the reads cost at that volume" "Retention and rollups" "Incidents" "Alerts" "Build order" "Not decided here"; do grep -q "^## $h" docs/design/uptime-checker.md || echo "MISSING: $h"; done`
prints nothing. `grep -c "T10" docs/design/uptime-checker.md` → at least 1.
`grep -c "CREATE TABLE" docs/design/uptime-checker.md` → at least 1.

### Step 3: Write the prototype and its tests

Create `packages/core/test/safe-fetch.test.ts` (plain vitest, no database). Every test injects `lookup` and
`request`; **no test opens a socket or resolves a real name**. The injected `request` records whether it was
called, so a refusal test can assert it never was.

**Verify**: `pnpm typecheck` → exit 0;
`pnpm --filter @command/core exec vitest run test/safe-fetch.test.ts` → all pass.

### Step 4: Prove nothing calls it and nothing in the database changed

**Verify**: `grep -rn "safe-fetch" packages apps --include=*.ts --include=*.tsx | grep -v "packages/core/test/safe-fetch.test.ts"`
prints nothing; `git status --short packages/db` prints nothing.

## Test plan

In `packages/core/test/safe-fetch.test.ts`:

- `isPublicAddress` is false for one representative address in each refused IPv4 range and each refused IPv6
  range (a table-driven test, one row per range, the row labeled with the range's name), and true for two
  ordinary public addresses of each family
- an IPv4-mapped IPv6 form of a private address is refused
- a hostname that resolves to one public and one private address is refused, and `request` is never called
- an IP-literal URL in a refused range is refused without calling `lookup`
- a hostname with no addresses is refused
- `ftp:`, `file:` and a URL with a username are refused
- for an allowed host, `request` receives the validated address as the pin and the original hostname in the URL
- a 302 response is returned with status 302 and no second request is made
- a body longer than `maxBytes` is cut at `maxBytes`
- a `request` that never answers is aborted at `timeoutMs` (use a short timeout and a promise that waits on the signal)
- an `UnsafeTargetError` message does not contain the resolved address

## Done criteria

- [ ] The heading check in step 2 prints nothing
- [ ] `pnpm typecheck` exits 0
- [ ] `pnpm test` exits 0, including at least 11 new tests in `safe-fetch.test.ts`
- [ ] `git status --short packages/db` prints nothing; `git diff improve/integration --stat -- packages/db` is empty
- [ ] The step 4 grep prints nothing
- [ ] `git diff improve/integration --stat` lists only the three in-scope files and `plans/README.md`
- [ ] `plans/README.md` row updated

## STOP conditions

- `packages/core/src/connector-runtime.ts` or its scheduler does not exist on your branch (plan 023 is not
  merged): the "Scheduling" section has nothing to build on.
- The prototype appears to need a dependency outside Node's built-ins, or a change to `packages/core/package.json`.
- A test cannot be written without real network access.
- You find a design question whose answer would change the data model in a way the document cannot leave
  open (for example, that per-check rows cannot be kept at all). Write it under "Decisions needed" and stop
  before the prototype.

## Merge note

Wave 5. Independent of plans 024 and 025: three new files, no shared file.

## Deploy notes

None. Nothing in this plan runs. The owner reads `docs/design/uptime-checker.md` and answers its decisions
(D5 among them); the checker, the retention job and alerts are later plans.

## Maintenance notes

- `isPublicAddress` is a security boundary. Any change needs a test row, and the list should be re-checked
  against the IANA registries when the checker is built.
- When the checker is built, the threat model's T10 changes from "Open" to a mitigation that names
  `safe-fetch.ts` and its tests, and ADR-0008 gains the retention decision.
- The webhook that delivers alerts is itself an operator-supplied URL: it must go through the same fetcher.
- Plan 024's maintenance note defers expiry for domains registered outside Cloudflare (an RDAP lookup) to
  this checker's follow-up; it needs the safe fetcher too.
