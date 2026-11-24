# Plan 023: Connections really sync: a connector registry, a scheduler, and "Sync now"

> **Executor instructions**: Read `plans/EXECUTOR.md` first. Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the next step. If anything in
> "STOP conditions" occurs, stop and report; do not improvise. When done, update this plan's row in
> `plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 4ed936b..HEAD -- packages/core/src/connectors.ts packages/core/src/crypto.ts packages/core/src/config.ts packages/core/src/admin.ts packages/core/src/rules.ts packages/db/src/schema/command.ts apps/web/src/instrumentation.ts "apps/web/src/app/(app)/connections/page.tsx" apps/web/scripts/command.ts apps/web/src/app/actions.ts`
> Plans 003, 004, 005, 007, 011, 013, 018 and 020 edit some of these files before you. That is expected: match
> the excerpts below **by content**, not by line number.

## Status

- **Priority**: P1
- **Effort**: L
- **Risk**: MED (first code that runs on a timer, decrypts stored credentials, and can mark resources missing)
- **Depends on**: plans/009-*.md, plans/011-*.md, plans/020-*.md
- **Category**: direction
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

Command's promise is "connect every account; the dashboard maintains itself". At `4ed936b` there is a connector
interface and a sync engine, but nothing ever calls them: no connector exists, nothing runs on a schedule, the
stored credentials are never decrypted, and the Connections page's "Sync failing" state cannot be reached.
Everything on screen comes from the demo seed. This plan builds the runtime that takes a declared connection
and actually syncs it, on a timer and on demand. It ships **no real provider**: plan 024 adds Cloudflare on top.

## Current state

- `packages/core/src/connectors.ts` holds the contract and the engine. The interface (lines 40-56):
  ```ts
  export interface Connector<Config = unknown, Secret = unknown> {
    provider: "docker" | "cloudflare";
    displayName: string;
    configSchema: z.ZodType<Config>;
    secretSchema: z.ZodType<Secret>;
    requiredPermissions: string[];
    resourceTypes: ResourceType[];
    /** Lower bound between scheduled syncs, to respect provider rate limits. */
    minSyncIntervalSeconds: number;
    supportsResourceFiltering: boolean;
    validateConnection(config: Config, secret: Secret, signal?: AbortSignal): Promise<{ ok: true } | { ok: false; error: string }>;
    listResources(config: Config, secret: Secret, signal?: AbortSignal): AsyncIterable<DiscoveredResource>;
  }
  ```
  `syncConnection(db, connectionId, discovered: DiscoveredResource[])` (line 95) runs in one transaction: it
  locks the connection row, upserts by `(connectionId, externalId)`, then marks **every active resource of that
  connection it was not given as `missing`**, including when it is given an empty list:
  ```ts
  seen.size ? notInArray(schema.resource.externalId, [...seen.keys()]) : undefined,
  ```
  then sets `lastSyncAt: now, lastError: null`, runs the rules for that connection and audits
  `connection.synced`. Its only caller is `packages/core/test/sync.test.ts`. Do not change its behavior.
- `packages/core/src/crypto.ts`: `decryptSecret(ciphertext, keyVersion, boundTo)` has no production caller.
  Credentials are written by `syncCommandConfig` (`packages/core/src/config.ts`, "Connections" section):
  `encryptSecret(JSON.stringify(c.credentials), id)` into `credentialCiphertext` / `credentialKeyVersion`,
  bound to the connection id. A connection with no `credentials` has both columns `null`.
- `packages/core/src/config.ts:56-70` validates a connection's settings only loosely:
  `provider: z.enum(["cloudflare", "docker"])`, `config: z.record(z.string(), z.unknown()).default({})`,
  `credentials: z.record(z.string(), z.string().min(1)).optional()`. `ConfigSyncResult` has `warnings: string[]`,
  which startup prints (`apps/web/src/lib/config.ts`, `applyConfigOnStartup`).
- `packages/db/src/schema/command.ts:116-139` (table `connection`): `provider` (enum `docker` | `cloudflare`),
  `config` (JSON), `credentialCiphertext`, `credentialKeyVersion`, `enabled`, `lastSyncAt`, `lastError`.
  `lastError` is only ever cleared (by `syncConnection`); nothing sets it.
- `apps/web/src/instrumentation.ts` runs once at server start and only applies `command.yaml`:
  ```ts
  export async function register() {
    if (process.env.NEXT_RUNTIME !== "nodejs") return;
    const [{ applyConfigOnStartup }, { getDb }] = await Promise.all([import("./lib/config"), import("@command/db")]);
    await applyConfigOnStartup(getDb());
  }
  ```
- `apps/web/src/app/(app)/connections/page.tsx`: `ConnectionCard` derives a status from `enabled`, `lastError`
  and `lastSyncAt` (Off / Sync failing / Waiting / Stale / Synced; "Stale" is older than 24 hours). The data is
  `listConnectionDetails` in `packages/core/src/admin.ts`, which returns `manageable` per connection. There is
  no sync button. Plan 018 replaced the sidebar copy "On every sync…" with interim text saying sync is not
  available yet; this plan makes the original claim true.
- `apps/web/scripts/command.ts`: `pnpm command check` calls `loadConfig()` and prints a one-line summary.
- `command.demo.yaml` declares two demo connections with no credentials (`demo-cloudflare`,
  `demo-docker`); the demo seed fills their resources. They must never be wiped by a sync.

**Decisions this work must stay consistent with** (quoted):

- ADR-0006: "Native connectors … Report facts: existence, status, stable external ids, provider metadata" and
  never "Decide which organization or product something belongs to". Command never does: "Call an AI by itself".
- ADR-0001: "There is no Redis or separate search engine in the MVP". No worker container either: the
  scheduler runs inside the web process (decision D3 in `plans/README.md`).
- ADR-0002: "Resources that disappear are never deleted. They're marked `missing`".
- Threat model T8: "Credentials are never selected into API, MCP or UI payloads."

## Design

**Files.** `packages/core/src/connector-runtime.ts` (new) holds the registry, the run functions and the
scheduler. Real providers will live in `packages/core/src/connectors/<provider>.ts` (plan 024); do not create
an `index.ts` in that directory, so `./connectors` keeps resolving to `connectors.ts`.

**Registry.**
```ts
const BUILT_IN: Connector[] = [];                       // plan 024 adds the Cloudflare connector here
export function getConnector(provider: string): Connector | undefined
export function registerConnector(connector: Connector): void   // replaces any connector for that provider
export function unregisterConnector(provider: string): void     // for tests: restores the built-in, if any
```
Tests register a fake connector under provider `"docker"` (the database enum allows only `docker` and
`cloudflare`) and unregister it in `afterAll`.

**One schema change.** Add `lastSyncAttemptAt: timestamp("last_sync_attempt_at", { withTimezone: true })`
(nullable) to `connection`. It is needed for three things `lastSyncAt` cannot do, because `lastSyncAt` only
moves on success: (1) a failing connection must not be retried on every tick; (2) "Sync now" must be refused
for a short while even after a failed attempt; (3) two server processes must not sync the same connection at
once. All three use one atomic claim:
```sql
UPDATE connection SET last_sync_attempt_at = now()
WHERE id = $1 AND enabled AND (last_sync_attempt_at IS NULL OR last_sync_attempt_at < $cutoff)
RETURNING id
```
Whoever gets a row back runs the sync; everyone else gets nothing. This replaces the advisory lock that
`plans/README.md` decision D3 mentions: a session-level advisory lock does not fit a connection pool, and a
transaction-level one would hold a transaction open during provider calls.

**`runConnectionSync(db, connectionId, opts?: { signal?: AbortSignal; timeoutMs?: number })`** returns
`{ ok: true; result: SyncResult } | { ok: false; error: string }` and never throws for provider trouble:

1. Load the connection. Missing → throw (a programming error). Disabled → `{ ok: false, error: "turned off" }`, no write.
2. `getConnector(provider)`; none → `{ ok: false, error: "no connector" }`, **no write to `lastError`**.
3. Parse `config` with `connector.configSchema`. Decrypt `credentialCiphertext` when present
   (`JSON.parse(decryptSecret(…, connection.id))`), else `{}`, and parse with `connector.secretSchema`. A
   failure in either is a configuration problem: record it (below) with a message naming the setting but never
   its value, for example `Configuration: accountIds is required`.
4. Collect `connector.listResources(config, secret, signal)` into an array, under
   `AbortSignal.any([opts.signal, AbortSignal.timeout(timeoutMs ?? 120_000)])`. More than 20,000 items → error.
5. **Only if the iterator finished normally**, call `syncConnection(db, connectionId, items)`. This is the rule
   that protects the catalog: *an empty or partial list is accepted only when the connector returned without
   throwing.* A connector that cannot reach its provider must throw, and then nothing is marked missing.
6. On any error from steps 3-5: in a **separate statement outside any transaction**,
   `UPDATE connection SET last_error = <safe message>`, and audit `connection.sync_failed`
   (`via: "system"`, `result: "failed"`, `details: { error: <safe message> }`). Log the full error to the
   server console.

Safe message: export `class ConnectorError extends Error` from `connectors.ts`; connectors throw it with a
message fit for an operator. The runtime stores `ConnectorError.message`; for any other error it stores
`Sync failed: <error.name>`. Before storing or logging, replace every occurrence of each decrypted credential
value (strings of 6+ characters) with `[redacted]`, strip control characters, and cap at 300 characters.

**`syncConnectionNow(db, ctx, connectionId)`** (a person pressed the button): `via === "mcp"` → `forbidden`;
`!ctx.canManageConnection(connectionId)` → `notFound("Connection")`; disabled →
`CommandError("invalid", "This connection is turned off in command.yaml")`; no connector →
`CommandError("invalid", "Command can't sync <provider> accounts yet")`; then the atomic claim with cutoff
`now - connector.minSyncIntervalSeconds`; no row → `CommandError("conflict", "It was synced a moment ago. Try
again in a minute")`. Audit `connection.sync_requested` with the actor, run `runConnectionSync`, and return its
outcome. A failed sync is returned as data (`ok: false`), not thrown, so the page can show the message.

**Scheduler.** `runDueSyncs(db, opts?: { intervalSeconds?: number; now?: Date })`: select enabled connections
that have a registered connector; for each, the atomic claim with cutoff
`now - max(intervalSeconds, connector.minSyncIntervalSeconds)`; run the claimed ones **one at a time**; return
`{ ran, failed }`. `startSyncScheduler(db, opts?)`: a module-level guard so it starts once, a `setInterval`
every 60 seconds (`.unref()`), a flag that skips a tick while the previous one is still running, a
`try/catch` around each tick that logs and never throws, and a returned `stop()` function.
`intervalSeconds` defaults to `COMMAND_SYNC_INTERVAL_MINUTES` × 60 (default 15 minutes, minimum 1).

## Commands you will need

| Purpose | Command | Expected |
|---|---|---|
| Typecheck | `pnpm typecheck` | exit 0 |
| Generate the migration | `pnpm db:generate` | writes one new numbered file under `packages/db/migrations/` plus `meta/` (not run during planning; it only writes files under `packages/db/migrations`) |
| This plan's tests | `pnpm --filter @command/core exec vitest run test/connector-runtime.test.ts` | all pass |
| All tests | `pnpm test` | all pass (the test setup applies migrations, so the new column exists) |
| Build | `pnpm build` | exit 0 (not re-run during planning) |

## Scope

**In scope**
- `packages/core/src/connector-runtime.ts` (create), `packages/core/src/connectors.ts` (add `ConnectorError` only), `packages/core/src/index.ts` (one export line)
- `packages/db/src/schema/command.ts` (one column), the generated migration and `meta/` files
- `packages/core/src/config.ts` (add `checkConnectionConfigs`; warnings in `syncCommandConfig`)
- `packages/core/src/admin.ts` (`listConnectionDetails`: add `hasConnector`, `lastSyncAttemptAt`)
- `packages/core/test/connector-runtime.test.ts` (create)
- `apps/web/src/instrumentation.ts`, `apps/web/scripts/command.ts` (`check`), `apps/web/src/app/actions.ts` (one action)
- `apps/web/src/components/admin/sync-now-button.tsx` (create), `apps/web/src/app/(app)/connections/page.tsx`
- `docs/adr/0006-rules-and-connectors.md` (addendum), `docs/deploy.md`, `.env.example` (two settings)

**Out of scope**
- `syncConnection`'s body and `packages/core/src/rules.ts`. Plan 009's tests pin their behavior.
- Any real provider, any outbound network call. `validateConnection` is not called by this plan.
- `packages/mcp/`: AI clients cannot trigger a sync.
- `command.demo.yaml`, `command.example.yaml`, the demo seed.
- Uptime checks (plan 026) and retention.

## Git workflow

Branch `improve/023-connector-runtime-scheduler-sync-now` from `improve/integration`. One plain-sentence
commit per green step group, for example `Connections sync on a schedule through a connector registry`. Commit
the generated migration and `meta/` snapshot in the same commit as the schema line. Never push.

## Steps

### Step 1: The column and its migration

Add `lastSyncAttemptAt` to `connection` in `packages/db/src/schema/command.ts`, directly after `lastSyncAt`.
Run `pnpm db:generate`.

**Verify**: `git status --short packages/db/migrations` shows exactly one new `.sql` file, one new
`meta/*_snapshot.json` and a modified `meta/_journal.json`; the SQL contains only
`ALTER TABLE "connection" ADD COLUMN "last_sync_attempt_at" timestamp with time zone;`. `pnpm typecheck` → exit 0.

### Step 2: Registry, `ConnectorError`, `runConnectionSync`

Write `connector-runtime.ts` as designed above (registry and `runConnectionSync` only). Export it from
`packages/core/src/index.ts` after the `./connectors` line. `connector-runtime.ts` may import from
`connectors.ts`, `crypto.ts`, `audit.ts`, `errors.ts` and `authz.ts`; it must not import `config.ts`.

**Verify**: `pnpm typecheck` → exit 0.

### Step 3: `syncConnectionNow`, `runDueSyncs`, `startSyncScheduler`

Add them to the same file. Write the claim as one Drizzle `update(...).set(...).where(...).returning(...)`.

**Verify**: `pnpm typecheck` → exit 0.

### Step 4: Tests

Create `packages/core/test/connector-runtime.test.ts`, modeled on `packages/core/test/sync.test.ts` and
`overview.test.ts`, id prefix `cr`. Set `process.env.COMMAND_ENCRYPTION_KEY ??= randomBytes(32).toString("base64")`
at the top as `config-health.test.ts` does. The fake connector takes its behavior from a variable the test
sets (items to yield, an error to throw after N items, a promise to wait on). Register it in `beforeAll`,
`unregisterConnector("docker")` in `afterAll`. Cases are in the test plan.

**Verify**: `pnpm --filter @command/core exec vitest run test/connector-runtime.test.ts` → all pass.

### Step 5: Report connection settings that do not fit their connector

In `packages/core/src/config.ts` add `checkConnectionConfigs(config: CommandConfig): string[]`: for each
connection with a registered connector, `safeParse` its `config` and (when present) `credentials`; return one
line per problem (`connections.<id>.config.<path>: <message>`), never including a value. A provider with no
registered connector produces no line. To avoid an import cycle, pass the lookup in:
`checkConnectionConfigs(config, getConnector)`.

- `syncCommandConfig` gains an optional last parameter `opts?: { getConnector?: … }` and pushes those lines
  into `result.warnings`, each prefixed `Connection settings: `. **The file still applies**: one mistyped
  connection must not block a change to people or roles.
- `apps/web/src/lib/config.ts` passes `getConnector` from core. `pnpm command check`
  (`apps/web/scripts/command.ts`) prints the lines and sets `process.exitCode = 1` when there are any.

**Verify**: `pnpm typecheck` → exit 0; `pnpm test` → all pass (the existing config tests still pass unchanged).

### Step 6: Start the scheduler

In `apps/web/src/instrumentation.ts`, after `applyConfigOnStartup`, import `startSyncScheduler` from
`@command/core` and call it with `getDb()` unless any of these holds: `process.env.COMMAND_SYNC_ENABLED === "false"`;
`process.env.NODE_ENV === "test"`; `process.env.NEXT_PHASE === "phase-production-build"` (confirm the constant's
value in `node_modules/next/dist/shared/lib/constants.js`, `PHASE_PRODUCTION_BUILD`). Log one line:
`[command] Connection sync is on, every N minutes` or `… is off (COMMAND_SYNC_ENABLED=false)`.

**Verify**: `pnpm typecheck && pnpm build` → exit 0, and the build output contains no `[command] Connection sync` line.

### Step 7: "Sync now" and truthful states on the Connections page

- `listConnectionDetails` adds `hasConnector: boolean` and `lastSyncAttemptAt`.
- `apps/web/src/app/actions.ts`: `syncConnectionNowAction(connectionId: string)` using the shared `attempt`
  wrapper (after plan 004 it is in `apps/web/src/lib/action.ts`), then `revalidatePath("/", "layout")`.
- `apps/web/src/components/admin/sync-now-button.tsx` (`"use client"`): copy
  `apps/web/src/components/admin/run-rules-button.tsx` (a `pill` button, transition, toast, `router.refresh()`),
  with lucide's `RefreshCwIcon`, label "Sync now" / "Syncing…". Success toast:
  `Synced. {created} new, {updated} updated, {missing} missing.` plus ` Rules placed {n}.` when `n > 0`.
  Failure: `toast.error` with the returned message.
- `ConnectionCard`: show the button in the bottom row when `c.manageable && c.enabled && c.hasConnector`. Add
  one state ahead of "Sync failing": enabled with no connector → `<Chip>No connector yet</Chip>`, text
  `Command can't sync {Provider} accounts yet`. For "Waiting", text becomes `First sync runs within a few minutes`.
  Restore the sidebar section "On every sync" to describe what now happens (new resources arrive unassigned,
  rules run right after, gone resources are marked missing), replacing plan 018's interim copy. `lastError`
  is shown as text only, as today.

**Verify**: `pnpm typecheck && pnpm build` → exit 0.

### Step 8: Documents

- `docs/adr/0006-rules-and-connectors.md`: append `## Addendum 2026-11 (runtime)`, 6-10 lines: registry and
  runtime module; the empty-list rule; `last_sync_attempt_at` and the claim; in-process scheduler, one
  connection at a time; settings that do not fit are warnings and stop only that connection.
- `docs/deploy.md` settings table and `.env.example`: `COMMAND_SYNC_ENABLED` (`false` turns scheduled sync
  off; "Sync now" still works) and `COMMAND_SYNC_INTERVAL_MINUTES` (default 15).

**Verify**: `grep -c "COMMAND_SYNC_ENABLED" docs/deploy.md .env.example` → at least 1 in each.

## Test plan

In `packages/core/test/connector-runtime.test.ts`:

- a successful run creates and updates resources, sets `lastSyncAt`, clears `lastError`, and an enabled
  matching rule places the new resource
- the decrypted credentials reach the connector, parsed by its secret schema
- a connector that throws after yielding one item records `lastError`, creates nothing, **marks nothing
  missing**, leaves `lastSyncAt` unchanged and writes a `connection.sync_failed` audit event
- a `ConnectorError` message is stored; another error stores only its name; a message containing the
  credential value is stored with `[redacted]`
- a connector that returns normally with zero items marks the connection's active resources `missing`
  (the documented rule)
- settings that fail the connector's schema record a `Configuration:` message and never call `listResources`
- a provider with no registered connector returns `ok: false` and leaves `lastError` untouched
- `syncConnectionNow`: someone who does not manage the connection gets `not_found`; an MCP principal gets
  `forbidden`; a disabled connection is `invalid`; a second press inside the minimum interval is `conflict`,
  including after a failed first attempt
- `runDueSyncs` skips a disabled connection and one attempted within the interval, and runs one that is due
- two overlapping `runDueSyncs` calls invoke the connector once (hold the fake on a promise, start both, release)
- `checkConnectionConfigs` reports a bad setting by path without echoing its value, and nothing for a
  provider with no connector

## Done criteria

- [ ] `pnpm typecheck` exits 0
- [ ] `pnpm test` exits 0, including at least 14 new tests in `connector-runtime.test.ts`; `sync.test.ts` passes unchanged
- [ ] `pnpm build` exits 0
- [ ] `git diff 4ed936b..HEAD --stat -- packages/db/migrations` shows exactly one new migration
- [ ] `grep -rn "decryptSecret" packages/core/src --include=*.ts | grep -v crypto.ts` shows `connector-runtime.ts`
- [ ] `grep -rn "syncConnectionNow\|runConnectionSync" packages/mcp/src` returns nothing
- [ ] `grep -n "fetch(" packages/core/src/connector-runtime.ts` returns nothing
- [ ] `plans/README.md` row updated

## STOP conditions

- `syncConnection` no longer marks unseen resources missing, or no longer runs in one transaction: the
  empty-list rule above was written against that behavior.
- Plan 009's tests for the sync engine are absent from `packages/core/test/` (the dependency is not merged).
- `pnpm db:generate` produces more than the one `ADD COLUMN`, or wants to alter another table (schema drift
  from an earlier plan: report it, do not hand-edit the migration).
- Registering connectors appears to need a new value in the `connection_provider` database enum.
- The build runs `register()` and starts the timer despite step 6's guards.

## Merge note

Wave 4. **Merge 020 before 023** (both edit `rules.ts` neighbors and the Rules and Connections pages; 023 does
not edit `rules.ts`). 023 is the only wave-4 plan that adds a migration. `plans/README.md` decision D3 should
be reworded after this lands: the claim on `last_sync_attempt_at` took the place of the advisory lock.

## Deploy notes

- Migration: applied automatically on start (Docker runs the migrator); for a checkout, `pnpm db:migrate`.
- New settings: `COMMAND_SYNC_ENABLED`, `COMMAND_SYNC_INTERVAL_MINUTES`.
- Until plan 024 lands, every connection shows "No connector yet". That is the truth, and the demo data stays.

## Maintenance notes

- Every connector must throw when it cannot complete a listing. Returning early with a partial list would mark
  real resources missing. Review each new connector for this first.
- A connector's `configSchema` must tolerate the shared `hosting` key (`config.hosting` is read by
  `syncConnection` as a fallback).
- If more than a few dozen connections are ever declared, run the due ones with a small concurrency limit
  instead of one at a time.
- Deferred: calling `validateConnection` from `pnpm command check --online`; a per-connection interval in
  `command.yaml`; structured logs for background failures.
