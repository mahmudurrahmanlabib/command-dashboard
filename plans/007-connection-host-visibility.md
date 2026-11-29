# Plan 007: A connection's host and name are shown only to people who may see the connection

> **Executor instructions**: Read `plans/EXECUTOR.md` first. Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the next step. If anything in the
> "STOP conditions" section occurs, stop and report. When done, update this plan's row in `plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 4ed936b..HEAD -- packages/core/src/catalog-views.ts packages/core/src/admin.ts packages/core/src/overview.ts "apps/web/src/app/(app)/p/[productId]/page.tsx" packages/core/test/admin.test.ts`
> If any of these changed, compare the "Current state" excerpts with the live code (match by content, line
> numbers may have moved). A mismatch in what the code does is a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: security
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

A connection is a provider account declared in `command.yaml` (a Docker host, a Cloudflare account). Its name and
its `host` setting are meant for the people who manage it, or who hold `connection:read` in the organization
that owns it (owners, admins, editors). Members and viewers hold only `resource:read`. Today the resource page
and the product page send the connection's raw `host` to anyone who can read the resource, and the product page
also sends the connection's name. An internal endpoint, and any user and password someone wrote into a host URL,
reaches people who are not supposed to see the connection at all. Separately, the Connections page masks
credentials in a host with a weaker helper than the one core already has, so a token-only URL
(`tcp://TOKEN@host`) or a host without a scheme (`user:pass@host`) is shown as written.

After this plan: name and host go only to people who may see the connection, and every host shown anywhere
passes through one redaction helper.

## Current state

Files and their roles:

- `packages/core/src/catalog-views.ts` — read models for the Resources, product and resource pages.
- `packages/core/src/overview.ts` — shell read models; holds `redactHost`, the good helper.
- `packages/core/src/admin.ts` — Settings, Rules and Connections read models; holds `safeHost`, the weak helper.
- `apps/web/src/app/(app)/p/[productId]/page.tsx` — renders the product's activity list.
- `apps/web/src/app/(app)/r/[resourceId]/page.tsx` — renders the resource page (already copes with nulls; not edited).

`packages/core/src/catalog-views.ts:452-465` returns the raw host first:

```ts
function connectionDetail(provider: string, config: unknown, resources: { metadata: Record<string, unknown> }[]): string | null {
  const cfg = (config ?? {}) as Record<string, unknown>;
  if (typeof cfg.host === "string") return cfg.host;
  if (provider === "cloudflare") {
    const names = [...new Set(resources.map((x) => readFact(x.metadata, "cloudflare.accountName")).filter(Boolean))];
    if (names.length === 1) return `account ${names[0]}`;
  }
  if (provider === "docker") {
    const hosts = [...new Set(resources.map((x) => readFact(x.metadata, "docker.host")).filter(Boolean))];
    if (hosts.length === 1) return hosts[0]!;
  }
  return null;
}
```

The two later branches read facts from the resources' own metadata. The viewer can already see those facts on
the resource, so they are not a leak. Only the `cfg.host` branch exposes connection settings.

`packages/core/src/catalog-views.ts:733-738` (in `getResourceOverview`) gates the name but not `detail`:

```ts
  // The connection's name is shown to people who can see the connection; everyone else sees only its provider.
  const connectionVisible =
    !!conn && (ctx.canManageConnection(conn.id) || (!!conn.ownerOrganizationId && ctx.can("connection:read", conn.ownerOrganizationId)));
  const connection = conn
    ? { id: conn.id, provider: conn.provider, name: connectionVisible ? conn.name : null, detail: connectionDetail(conn.provider, conn.config, [res]), lastSyncAt: conn.lastSyncAt }
    : null;
```

`packages/core/src/catalog-views.ts:500-505` (in `getProductOverview`) loads connections without their owner,
and `:609-622` sends name and detail with no gate:

```ts
        .select({ id: schema.connection.id, provider: schema.connection.provider, name: schema.connection.name, config: schema.connection.config, lastSyncAt: schema.connection.lastSyncAt })
...
    activity.push({
      kind: "sync",
      at: c.lastSyncAt,
      provider: c.provider,
      connectionName: c.name,
      detail: connectionDetail(c.provider, c.config, mine),
```

The activity item's type is at `catalog-views.ts:436`: `connectionName: string`.

`packages/core/src/overview.ts:307-314`, the helper to keep:

```ts
export function redactHost(host: unknown): string | undefined {
  if (typeof host !== "string" || !host) return undefined;
  return host.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@\s]*@/i, "$1••••@").replace(/^[^/@:\s]+:[^/@\s]+@/, "••••@");
}
```

Its second pattern needs `user:pass@`. A scheme-less `token@host` passes through unmasked.

`packages/core/src/admin.ts:110-114`, the helper to delete, and `:136-137` where it is used:

```ts
/** Never show a password that someone put in a URL's user-info. */
function safeHost(v: unknown): string | undefined {
  const s = str(v);
  return s?.replace(/^([a-z][a-z0-9+.-]*:\/\/[^:@/]+):[^@/]*@/i, "$1:‹redacted›@");
}
...
  if (safeHost(c.host)) out.host = safeHost(c.host);
  if (safeHost(c.endpoint)) out.endpoint = safeHost(c.endpoint);
```

`safeConnectionConfig` feeds two places: the effective-config view (`admin.ts:349`) and `listConnectionDetails`
(`admin.ts:505`), which the Connections page renders.

Render sites:

- `apps/web/src/app/(app)/r/[resourceId]/page.tsx:163` — `{connection.name ?? provider}`; `:305` —
  `sub: [when(h.at), h.detail].filter(Boolean).join(" · ")`. Both already handle null. No change.
- `apps/web/src/app/(app)/p/[productId]/page.tsx:342` — `sub: \`${when(a.at)} · ${a.detail ?? a.connectionName}\``.
  With both null this would print "null".

Existing test expectations that this plan changes (they pin the old mask string):

- `packages/core/test/admin.test.ts:164` — `expect(config.connections[0]!.config.host).toBe("ssh://deploy:‹redacted›@host-a");`
- `packages/core/test/admin.test.ts:222` — `expect(docker.details).toEqual({ host: "ssh://deploy:‹redacted›@host-a", endpoint: "tcp://u:‹redacted›@10.0.0.5:2376" });`

Existing expectations that must keep passing unchanged: `packages/core/test/overview.test.ts:114-117`
(`redactHost` cases) and `packages/core/test/catalog-views.test.ts:164`
(`expect(r.connection).toMatchObject({ provider: "docker", detail: "cv-host" })`; the viewer there is an editor in
the organization that owns the connection, so she still sees it).

The visibility rule already exists in two other shapes; this plan uses the same rule, not a new one:
`overview.ts:40-47` (`visibleConnectionCondition`) and `admin.ts:420`.

## Commands you will need

| Purpose | Command | Expected |
|---|---|---|
| Typecheck | `pnpm typecheck` | exit 0 |
| New tests | `pnpm --filter @command/core exec vitest run test/connection-visibility.test.ts` | all pass |
| All core tests | `pnpm test` | all pass (69 at baseline, plus the new file) |

## Scope

**In scope**:
- `packages/core/src/catalog-views.ts` (`connectionDetail`, the sync activity item and its type, the resource overview's `connection`)
- `packages/core/src/overview.ts` (`redactHost` only)
- `packages/core/src/admin.ts` (`safeHost`, `safeConnectionConfig` only)
- `apps/web/src/app/(app)/p/[productId]/page.tsx` (the `case "sync"` line only)
- `packages/core/test/connection-visibility.test.ts` (create)
- `packages/core/test/admin.test.ts` (lines 164 and 222 only)

**Out of scope**:
- `apps/web/src/app/(app)/r/[resourceId]/page.tsx` and `connections/page.tsx` — they already render what core returns.
- `listConnections` and `visibleConnectionCondition` in `overview.ts` — already correct.
- Any other part of `catalog-views.ts` or `admin.ts`. Plans 008 and 012 edit other functions in the same files.
- Facts shown on the resource page (`flattenFacts`). They are the resource's own metadata, visible by design.

## Git workflow

- Branch `improve/007-connection-host-visibility` from `improve/integration`.
- One or two commits, each a plain sentence, e.g. `Connection hosts and names go only to people who may see the connection`.
- Do not push.

## Steps

### Step 1: Make `redactHost` mask a scheme-less token

In `packages/core/src/overview.ts`, change the second replacement so that anything before an `@` at the start of a
scheme-less host is masked, with or without a colon: `/^[^/@\s]+@/` → `"••••@"`. A host name cannot contain `@`,
so nothing legitimate is lost. Keep the first replacement and the doc comment (extend the comment by one clause).

**Verify**: `pnpm --filter @command/core exec vitest run test/overview.test.ts` → all pass, including the four
existing `redactHost` expectations.

### Step 2: One redaction helper in `admin.ts`

In `packages/core/src/admin.ts`: delete `safeHost`. Import `redactHost` from `./overview` (check the file's
existing imports from `./overview` and add to them). In `safeConnectionConfig` use
`const host = redactHost(c.host); if (host) out.host = host;` and the same for `endpoint`. `redactHost` returns
`undefined` for a non-string or empty value; `safeHost` also dropped whitespace-only strings through `str()`,
so keep that: pass `str(c.host)` and `str(c.endpoint)` into `redactHost`.

Update the two expectations in `packages/core/test/admin.test.ts`:

- line 164 → `"ssh://••••@host-a"`
- line 222 → `{ host: "ssh://••••@host-a", endpoint: "tcp://••••@10.0.0.5:2376" }`

**Verify**: `grep -n "safeHost\|‹redacted›" packages/core/src packages/core/test -r` → no matches;
`pnpm --filter @command/core exec vitest run test/admin.test.ts` → all pass.

### Step 3: Gate and redact the connection detail in `catalog-views.ts`

1. Add a small helper near `connectionDetail`:

   ```ts
   /** Who may see a connection's name and settings: its managers, and people with connection:read in the organization that owns it. */
   function canSeeConnection(ctx: AuthContext, conn: { id: string; ownerOrganizationId: string | null }): boolean {
     return ctx.canManageConnection(conn.id) || (!!conn.ownerOrganizationId && ctx.can("connection:read", conn.ownerOrganizationId));
   }
   ```

2. Give `connectionDetail` a fourth parameter `visible: boolean`. The `cfg.host` branch runs only when `visible`
   is true, and returns `redactHost(cfg.host) ?? null`. When `visible` is false, fall through to the two
   metadata branches. The `docker.host` branch also returns its value through `redactHost`.
3. In `getResourceOverview`, compute `connectionVisible` with `canSeeConnection` and pass it to `connectionDetail`.
4. In `getProductOverview`, add `ownerOrganizationId: schema.connection.ownerOrganizationId` to the connections
   select. In the sync activity item send `connectionName: canSeeConnection(ctx, c) ? c.name : null` and pass the
   same boolean to `connectionDetail`.
5. Change the activity type at the `kind: "sync"` line to `connectionName: string | null`.

Import `redactHost` from `./overview` if `catalog-views.ts` does not already import from it. If that creates an
import cycle that breaks typecheck or tests, see STOP conditions.

**Verify**: `pnpm typecheck` → the only error, if any, is in `p/[productId]/page.tsx` at the `case "sync"` line
(fixed in step 4). `pnpm --filter @command/core exec vitest run test/catalog-views.test.ts` → all pass.

### Step 4: Product page fallback

In `apps/web/src/app/(app)/p/[productId]/page.tsx`, `case "sync"`, build the subtitle the way the resource page
does, so a hidden connection shows the time alone and the title still names the provider:

```ts
sub: [when(a.at), a.detail ?? a.connectionName].filter(Boolean).join(" · "),
```

**Verify**: `pnpm typecheck` → exit 0.

### Step 5: Tests

Create `packages/core/test/connection-visibility.test.ts` (see Test plan).

**Verify**: `pnpm test` → all pass.

## Test plan

New file `packages/core/test/connection-visibility.test.ts`, modeled on `packages/core/test/overview.test.ts`
(same `beforeAll` shape, `ui()` helper, `pool.end()` in `afterAll`). Use the id prefix `cx` for everything
(`usr_cx…`, `org_cx…`, `con_cx…`, `res_cx…`, `prd_cx…`). Fixture: one organization; an `owner`, an `editor` and a
`viewer` member; one product; one connection owned by the organization with
`config: { host: "tcp://deploy:FAKE-pw@cx-host:2376" }` and `lastSyncAt` set; one active connector resource in the
product on that connection with no `docker.host` in its metadata. A second connection with no owner
(instance-level) and `config: { host: "FAKE-token@cx-shared" }`, plus one resource from it assigned to the same
product. A third connection owned by the organization with `config: { host: "tcp://FAKE-token@cx-b:2376", endpoint: "u:FAKE-pw@cx-c" }`.

Cases:

1. `it("shows a viewer the provider only, on a resource")` — `getResourceOverview` as the viewer:
   `connection.name` is null, `connection.detail` is null, `connection.provider` is `"docker"`, and the history's
   `found` item has `detail` null.
2. `it("shows a viewer the provider only, in product activity")` — `getProductOverview` as the viewer: every
   `kind: "sync"` item has `connectionName` null and `detail` null.
3. `it("shows an editor the redacted host")` — as the editor: resource `connection.detail` is
   `"tcp://••••@cx-host:2376"` and `connection.name` is the connection's name; the product's sync item matches.
4. `it("hides an instance-level connection from organization owners")` — as the owner, the resource from the
   ownerless connection has `connection.name` null and `detail` null.
5. `it("masks token-only and scheme-less credentials on the Connections page")` — `listConnectionDetails` as the
   owner: the third connection's `details` equals `{ host: "tcp://••••@cx-b:2376", endpoint: "••••@cx-c" }`.
6. `it("never returns a credential in any of these read models")` — `JSON.stringify` of all the results above
   does not match `/FAKE-/`.
7. `it("still uses facts the viewer can already see")` — add `metadata: { docker: { host: "cx-fact-host" } }` to a
   second resource on the first connection; as the viewer its `connection.detail` is `"cx-fact-host"`.

## Done criteria

- [ ] `pnpm typecheck` exits 0
- [ ] `pnpm test` exits 0, with `test/connection-visibility.test.ts` present and its 7 tests passing
- [ ] `grep -rn "safeHost" packages apps --include='*.ts' --include='*.tsx' --exclude-dir=node_modules` returns nothing
- [ ] `grep -n "return cfg.host" packages/core/src/catalog-views.ts` returns nothing
- [ ] `git status` shows only the files in scope
- [ ] `plans/README.md` row for 007 updated

## STOP conditions

- `connectionDetail` or `getResourceOverview` no longer matches the excerpts in a way that changes behavior
  (for example the gate already exists).
- Importing `redactHost` into `catalog-views.ts` or `admin.ts` creates an import cycle that fails typecheck or
  makes a test file fail to load. Do not move `redactHost` to another module on your own; report it.
- Any existing test other than the two named `admin.test.ts` expectations fails after your change.
- You find another read model that returns `connection.config` or a connection name without a visibility check.
  Report it; do not widen the plan.

## Merge note

Plans 008 and 012 also edit `catalog-views.ts` and `admin.ts`, in other functions (008: the proposer-label
helpers; 012: the change-set visibility loops). This plan is in wave 1 and merges first. Keep the edits to the
functions named in Scope so those merges stay clean.

## Deploy notes

None. No schema change and no setting. People without connection access will see the provider name where they
used to see the host.

## Maintenance notes

- Any new place that shows a connection's name, host or endpoint must use `canSeeConnection` (or
  `visibleConnectionCondition` in SQL) and `redactHost`. A reviewer should grep for `\.config` on connection rows.
- Plan 023 adds real connectors and will store more settings in `connection.config`. `safeConnectionConfig` is
  the allow-list for what may be shown; new keys must be added there deliberately.
- The redaction covers user-info in a host. It does not cover a secret placed in a path or query string; hosts
  are documented as non-secret settings and credentials belong in the connection's encrypted `credentials`.
