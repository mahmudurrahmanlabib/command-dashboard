# Plan 016: Every page answers at once and does a fraction of the database work

> **Executor instructions**: Read `plans/EXECUTOR.md` first. Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the next step. If anything in the
> "STOP conditions" section occurs, stop and report. When done, update this plan's row in `plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 4ed936b..HEAD -- packages/core/src/health.ts packages/core/src/dashboards.ts packages/core/src/home.ts apps/web/src/lib/shell-data.ts apps/web/src/components/shell "apps/web/src/app/(app)/page.tsx" "apps/web/src/app/(app)/o/[orgId]/page.tsx" "apps/web/src/app/(app)/d/[dashboardId]/page.tsx"`
> Plan 012 lands before this one and edits the two organization and dashboard pages and `home.ts`
> (`getPendingByOrg`), so a diff there is expected. Compare the "Current state" excerpts with the live code by
> content. Stop only if a function this plan changes is gone or already does what the step asks.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: MED (five read paths change; their results must stay identical)
- **Depends on**: 012
- **Category**: perf
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

Clicking anything in the sidebar shows nothing until the whole next page has rendered on the server, because
there is no loading state anywhere. And each render does much more database work than it needs:

- Every page computes a full seven-day incident time series just to show up to five notifications.
- A dashboard loads its widgets' data one query after another. The built-in "Product overview" template can
  produce twenty product cards, twenty resource lists and four health widgets: about sixty-six round trips in a
  row, and the range pills then recompute the health widgets a second time.
- The Dashboards list loads every saved version of every dashboard to show who edited the current one.
- Home's "next renewal" number is taken from the first six domains by expiry date, so six expired domains hide it.

After this plan a navigation shows a skeleton at once, the shell reads five rows instead of a series, a dashboard
loads its data in a few concurrent batches, and the results on screen are the same.

## Current state

### No loading state

`apps/web/src/app/(app)/` contains `layout.tsx`, `error.tsx`, `not-found.tsx`, `page.tsx` and the route folders.
There is no `loading.tsx`, and `grep -rn "Suspense" apps/web/src` finds nothing. `layout.tsx:6-10`:

```ts
// Every page reads the session or the database per request. Never prerender (images build without a DB).
export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [{ orgs, summary }, currentOrgId, jar] = await Promise.all([getShellData(), getCurrentOrgId(), cookies()]);
```

Pages render `<TopBar>` themselves. On the organization page (`o/[orgId]/page.tsx`) and the dashboard page
(`d/[dashboardId]/page.tsx`) its child is `<TodayStrip organizationId={orgId} />`
(`apps/web/src/components/shell/today-strip.tsx:53-56`), an async component that awaits
`getActivity(db, ctx, { organizationId })` (four to five queries) before the page can finish.

Page wrappers: `PageHeader` and `PageBody` in `apps/web/src/components/cmd/primitives.tsx:158-170`. Cards use the
`.card` class (`apps/web/src/app/globals.css`, `background: var(--card); border-radius: 22px`). There is no
skeleton class; Tailwind's `animate-pulse` is available.

### The shell — `apps/web/src/lib/shell-data.ts:12-20`

```ts
export const getShellData = cache(async () => {
  const { ctx, db, session } = await requireContext();
  const [orgs, summary, issues] = await Promise.all([
    listOrganizations(db, ctx),
    getNavSummary(db, ctx),
    getIssues(db, ctx, {}, { days: 7 }),
  ]);
  return { ctx, db, session, orgs, summary, issues };
});
```

The only reader of `issues` is `apps/web/src/components/shell/top-bar.tsx:20`:
`...issues.open.slice(0, 5).map<Notice>((i) => ({ kind: "issue", id: i.id, title: i.title, detail: \`${i.resourceName} · ${ago(i.startedAt)}\`, href: \`/r/${i.resourceId}\`, severity: i.severity }))`.

### `getIssues` — `packages/core/src/health.ts:159-231`

It selects every incident open or resolved in the window (no limit), then:

```ts
  const openAt = (t: number) => rows.filter((r) => r.startedAt.getTime() <= t && (!r.resolvedAt || r.resolvedAt.getTime() > t)).length;
  const buckets = days * 4;
  const width = (now - since.getTime()) / buckets;
  ...
  for (let b = 0; b < buckets; b++) {
    const t0 = since.getTime() + b * width;
    const t1 = t0 + width;
    let max = openAt(t0);
    let maxAt = t0;
    for (const r of rows) {
      const s = r.startedAt.getTime();
      if (s > t0 && s < t1) {
        const n = openAt(s);
        if (n > max) [max, maxAt] = [n, s];
      }
    }
    series.push({ at: new Date(t0).toISOString(), open: max });
    if (max > peak.open) peak = { open: max, at: new Date(maxAt).toISOString() };
  }
```

`openAt` scans all rows and is called once per bucket and once per incident per bucket: quadratic in incidents.
The returned `open` list is `open.slice(0, 8)` with `{ id, title, severity, startedAt (ISO string), resourceId,
resourceName }`. Index available: `incident_open_idx` on `(status, started_at)`
(`packages/db/src/schema/command.ts:269`).

### `getDomainExpiry` — `packages/core/src/health.ts:38-57`

Rows are ordered by `expiresAt` ascending (expired first) and `items: all.slice(0, opts.limit ?? 6)`.
`apps/web/src/app/(app)/page.tsx:18` asks for `{ limit: 6 }` and `:34` does
`const nextRenewal = expiry.items.find((d) => d.daysLeft >= 0);`.

### `getDashboard` — `packages/core/src/dashboards.ts:38-74`

```ts
  for (const p of products) {
    const counts = await db
      .select({ type: schema.resource.type, n: sql<number>`count(*)::int` })
      .from(schema.resource)
      .where(eq(schema.resource.productId, p.id))
      .groupBy(schema.resource.type);
    data.products[p.id] = { id: p.id, name: p.name, logo: p.logo, counts: Object.fromEntries(counts.map((c) => [c.type, c.n])) };
  }
  for (const w of layout.widgets) {
    if (w.type !== "resource-list") continue;
    ...
    const { items } = await searchResources(db, ctx, { organizationId: row.organizationId, productId: cfg.productId, type: cfg.resourceType, limit: cfg.limit ?? 10 });
    data.lists[w.id] = items;
  }
  for (const w of layout.widgets) {
    ...
    if (w.type === "domain-expiry") data.health[w.id] = await getDomainExpiry(db, ctx, scope, { limit: cfg.limit, warnDays: cfg.warnDays });
    else if (w.type === "uptime") data.health[w.id] = await getUptime(db, ctx, scope, { days: cfg.days });
    else if (w.type === "issues") data.health[w.id] = await getIssues(db, ctx, scope, { days: cfg.days });
    else if (w.type === "hosting") data.health[w.id] = await getHosting(db, ctx, scope);
  }
```

The per-product count is the one resource query in this file without `visibleResourceCondition(ctx)`. It is safe
today (the products come from `listProducts`, which checks `resource:read` in the organization) but breaks the
codebase rule. `getDashboard` has two callers, both passing the connection pool, never a transaction:
`apps/web/src/app/(app)/d/[dashboardId]/page.tsx:37` and `packages/mcp/src/index.ts:170`. The pool holds 10
connections (`packages/db/src/index.ts`).

`d/[dashboardId]/page.tsx:45-54` recomputes when the range pills are used and throws the first results away:

```ts
  if (range) {
    for (const w of layout.widgets) {
      const cfg = w.config as { productId?: string };
      const scope = { organizationId: orgId, productId: cfg.productId };
      if (w.type === "uptime") data.health[w.id] = await getUptime(db, ctx, scope, { days });
      else if (w.type === "issues") data.health[w.id] = await getIssues(db, ctx, scope, { days });
    }
  }
```

### `listDashboardSummaries` — `packages/core/src/home.ts:323-360`

It calls `listDashboards`, then re-reads `layout` for the same rows, and loads **every** `dashboard_version` row
of those dashboards to pick one each: `versions.find((x) => x.dashboardId === d.id && x.revision === d.revision)`.
The unique index `dashboard_version_rev_uq` on `(dashboard_id, revision)`
(`packages/db/src/schema/command.ts:318`) fits an exact join. `o/[orgId]/page.tsx:31-32` calls it only to decide
a redirect: `if (view !== "overview" && dashboards.length) redirect(\`/d/${dashboards[0]!.id}\`);`.

### Shapes that must not change

`WidgetData` (`dashboards.ts:29-35`): `resources`, `lists`, `products` (`{ id, name, logo, counts }`), `health`
keyed by widget id. `Issues`: `days, open, openCount, bySeverity, series ({ at, open }), peak ({ open, at }),
resolvedInWindow, mttrMinutes`. `DomainExpiry`: `items, total, expired, soon, warnDays` (this plan **adds**
`nextRenewal`). `DashboardSummary`: `id, organizationId, title, description, revision, updatedAt, sections,
widgets, widgetTypes, editedBy`. `apps/web/src/components/dashboard/widgets.tsx` and
`components/health/health-widgets.tsx` read these and are not edited.

## Commands you will need

| Purpose | Command | Expected |
|---|---|---|
| Typecheck | `pnpm typecheck` | exit 0 |
| New tests | `pnpm --filter @command/core exec vitest run test/page-load.test.ts` | all pass |
| All core tests | `pnpm test` | all pass, existing files unchanged |
| Build | `pnpm build` | exit 0 (not re-run during planning) |

## Scope

**In scope**:
- `apps/web/src/app/(app)/loading.tsx` (create)
- `apps/web/src/components/shell/today-strip.tsx` (add an exported skeleton), `top-bar.tsx`, `apps/web/src/lib/shell-data.ts`
- `apps/web/src/app/(app)/page.tsx`, `o/[orgId]/page.tsx`, `d/[dashboardId]/page.tsx`
- `packages/core/src/health.ts` (`getIssues`, `getDomainExpiry`, new `listOpenIncidents`)
- `packages/core/src/dashboards.ts` (`getDashboard` only)
- `packages/core/src/home.ts` (`listDashboardSummaries` only)
- `packages/core/test/page-load.test.ts` (create)

**Out of scope**:
- `getUptime`, `getOrgHealthRollup`, `getResourceHealthContext` and any query on `uptime_check`. They rescan the
  same window several times, but only the demo seed writes that table today. Deferred to plan 026.
- `components/dashboard/widgets.tsx`, `components/health/health-widgets.tsx`, `canvas.tsx`.
- `getNavSummary` and `listChangeSets` (plan 012 already made the latter cheap).
- `packages/mcp/src/index.ts` (it keeps calling `getDashboard(db, ctx, id)`; the new option is optional).
- Existing test files. They must pass unchanged.

## Git workflow

- Branch `improve/016-pages-load-fast` from `improve/integration`.
- Commit per step group, one plain sentence each, e.g. `Dashboards load their widget data in a few batches instead of one query per widget`.
- Do not push.

## Steps

### Step 1: `listOpenIncidents`, and the shell uses it

In `health.ts` add, next to `getIssues`:

```ts
/** Open incidents the viewer can see, newest first, and how many there are in all. For the notifications menu. */
export async function listOpenIncidents(db: Tx, ctx: AuthContext, scope: HealthScope = {}, opts: { limit?: number } = {}): Promise<{ items: Issues["open"]; total: number }>
```

Two queries run with `Promise.all`: the items (`incident` joined to `resource`, `where and(scoped(ctx, scope),
eq(incident.status, "open"))`, `orderBy desc(startedAt)`, `limit(opts.limit ?? 5)`, same six fields as
`Issues["open"]`, `startedAt` as an ISO string) and a `count(*)` with the same `where`.

In `shell-data.ts` replace `getIssues(db, ctx, {}, { days: 7 })` with `listOpenIncidents(db, ctx, {}, { limit: 5 })`
and return it as `openIncidents`. In `top-bar.tsx` read `openIncidents.items` where it read `issues.open.slice(0, 5)`.

**Verify**: `pnpm typecheck` → exit 0. `grep -rn "getIssues" apps/web/src/lib apps/web/src/components/shell` → no matches.

### Step 2: `getIssues` without the rescans

Keep the query and every returned value. Replace `openAt` with two sorted number arrays and a binary search:
`starts` = every `startedAt`, sorted; `ends` = for rows with a `resolvedAt`, `Math.max(resolvedAt, startedAt)`,
sorted. Then `openAt(t) = countLessOrEqual(starts, t) - countLessOrEqual(ends, t)`, which equals the old filter
for every `t` (an incident counts from its start, and stops counting at the instant it is resolved). For the
"starts inside this bucket" loop, walk `starts` with an index that only moves forward across buckets instead of
scanning all rows per bucket. Keep the strict comparisons (`s > t0 && s < t1`, `n > max`) so ties resolve as before.

**Verify**: `pnpm --filter @command/core exec vitest run test/config-health.test.ts test/home.test.ts` → all pass.

### Step 3: `nextRenewal`

`getDomainExpiry` returns one more field, computed over **all** rows before the slice:
`nextRenewal: { id, name, expiresAt, daysLeft } | null` = the first row with `daysLeft >= 0`. Add it to the
`DomainExpiry` type. In `(app)/page.tsx` use `expiry.nextRenewal` in place of the `items.find(...)`.

**Verify**: `pnpm typecheck` → exit 0.

### Step 4: `getDashboard` in batches

Signature: `getDashboard(db, ctx, id, opts: { days?: number } = {})`. When `opts.days` is set, `uptime` and
`issues` widgets use it instead of their configured `days`.

1. Product counts: one query for all referenced products,
   `select product_id, type, count(*) … where and(visibleResourceCondition(ctx), inArray(resource.productId, productIds)) group by product_id, type`.
   Import `visibleResourceCondition` from `./authz`.
2. Build one list of loader tasks: one per `resource-list` widget and one per health widget. Deduplicate by a key
   of the widget type and everything that affects the result (`productId`, `resourceType`, `limit`, `warnDays`,
   effective `days`); widgets that share a key share one promise.
3. Run the distinct tasks with a concurrency of at most 6 (a small local helper; the pool has 10 connections and
   other requests need some). Assign each result to `data.lists[w.id]` or `data.health[w.id]` for every widget
   with that key.

Add a one-line comment above the function: it must be called with the pool, not inside `db.transaction`,
because it issues concurrent queries.

In `d/[dashboardId]/page.tsx`: compute `days` from `range` before calling, pass
`getDashboard(db, ctx, dashboardId, range ? { days: parseRange(range) } : {})`, and delete the `if (range) { … }`
recompute block. The `days` value shown by the range pills when no range is chosen stays derived from the first
uptime widget's config, as now.

**Verify**: `pnpm typecheck` → exit 0; `pnpm test` → all pass.

### Step 5: `listDashboardSummaries` in one query

Replace the three reads with one: `dashboard` (filtered exactly as `listDashboards` filters:
`ctx.can("dashboard:read", organizationId)` for one organization, else `ctx.orgIdsWith("dashboard:read")`;
ordered by title) `leftJoin dashboardVersion on (dashboardVersion.dashboardId = dashboard.id and
dashboardVersion.revision = dashboard.revision)` `leftJoin user on user.id = dashboardVersion.createdByUserId`,
selecting the dashboard columns, `layout`, and the version's `createdByUserId`, `createdVia` and the user's
`name`. `editedBy` is null when the join found no version row.

In `o/[orgId]/page.tsx`, decide the redirect from `listDashboards(db, ctx, orgId)` (ids only), and call
`listDashboardSummaries` only when the overview is going to render.

**Verify**: `pnpm --filter @command/core exec vitest run test/home.test.ts` → all pass.

### Step 6: Loading state and streamed Today strip

1. `apps/web/src/app/(app)/loading.tsx`: a server component with no data access. A wrapper
   `<div role="status" aria-label="Loading">`, then the page skeleton built from the real wrappers: a 68px-high
   rounded-full block where the top bar sits (inside the same padding `TopBar` uses:
   `pl-14 pr-[14px] pt-1.5 md:pl-[14px]`), `<PageHeader>` holding a 60px circle and a 220px-wide text bar, and
   `<PageBody>` holding three `.card` blocks of fixed heights (for example 196, 196 and 320 pixels). Placeholder
   blocks use `background: var(--card2)` and `className="motion-safe:animate-pulse"`. No new colors, no text.
2. `today-strip.tsx`: export `TodayStripSkeleton`, the same outer pill (`aria-label="Today’s activity"`, same
   classes and `var(--inv)` background) and "Today" label with an empty orange track, no links.
3. On the organization and dashboard pages wrap the strip:
   `<TopBar><Suspense fallback={<TodayStripSkeleton />}><TodayStrip organizationId={orgId} /></Suspense></TopBar>`.

**Verify**: `pnpm typecheck` → exit 0. `test -f "apps/web/src/app/(app)/loading.tsx"` → exit 0.
`grep -rln "Suspense" "apps/web/src/app/(app)"` → the two page files. `pnpm build` → exit 0.

### Step 7: Tests

Create `packages/core/test/page-load.test.ts` (see Test plan).

**Verify**: `pnpm test` → all pass.

## Test plan

New file `packages/core/test/page-load.test.ts`, modeled on `packages/core/test/overview.test.ts`; for the health
fixtures (resources with `expiresAt`, `incident` rows) copy the insert shapes from
`packages/core/test/config-health.test.ts`. Id prefix `pl`. Two organizations A and B, one member of A only.

1. `it("lists open incidents newest first with the real total, and none from another organization")` — 7 open
   and 2 resolved incidents in A, 3 open in B. As the member of A: `items.length === 5`, `total === 7`, ordered
   by `startedAt` descending, no B incident id present.
2. `it("computes the same concurrent-issues series as a direct count")` — a fixture of about 12 incidents with
   overlaps, one resolved at the exact moment another starts, one still open, one started before the window.
   In the test, recompute the expected series with the plain definition (for each bucket: the count at the
   bucket's start and at every incident start strictly inside it, maximum wins, earliest wins ties) from the
   fixture rows, and compare `series` values and `peak.open` to `getIssues(...)`. Compare `open` counts, not
   timestamps of `at`, because `now` differs by milliseconds between the call and the test.
3. `it("finds the next renewal behind six expired domains")` — 7 expired domains and 1 expiring in 12 days in A:
   `getDomainExpiry(ctx, { organizationId: A }, { limit: 6 })` has `items.length === 6`, all expired, and
   `nextRenewal.daysLeft` is 11 or 12.
4. `it("returns the same dashboard data in batches as it did one query at a time")` — a dashboard in A whose
   layout (build it with `normalizeLayout`, as `core.test.ts` does) has two `product-summary` widgets for two
   products, two `resource-list` widgets with different filters and two with identical config, and one of each
   health widget. Assert concrete values: each product's `counts` by type, each list's ids in order, the two
   identical lists equal each other, `health[uptimeId].days` and `health[issuesId].days` equal the widget config.
5. `it("uses the requested range for uptime and issues widgets only")` — `getDashboard(..., { days: 90 })`:
   those two widgets report `days: 90`; the `domain-expiry` result is unchanged.
6. `it("says who saved the current revision, from one row per dashboard")` — insert three `dashboard_version`
   rows for one dashboard (revisions 1 to 3, different users) and set the dashboard's revision to 3:
   `listDashboardSummaries` returns `editedBy.userId` of revision 3; a dashboard with no version row has
   `editedBy === null`; a member of B gets `[]` for organization A.

## Done criteria

- [ ] `pnpm typecheck` exits 0
- [ ] `pnpm test` exits 0; `test/page-load.test.ts` exists with the 6 tests passing; no existing test file modified (`git diff --stat improve/integration -- packages/core/test` lists only the new file)
- [ ] `test -f "apps/web/src/app/(app)/loading.tsx"`
- [ ] `grep -n "getIssues" apps/web/src/lib/shell-data.ts` returns nothing
- [ ] `grep -n "for (const p of products)" packages/core/src/dashboards.ts` returns nothing
- [ ] `grep -n "if (range) {" "apps/web/src/app/(app)/d/[dashboardId]/page.tsx"` returns nothing
- [ ] `pnpm build` exits 0
- [ ] `git status` shows only the files in scope; `plans/README.md` row for 016 updated

## STOP conditions

- An existing test in `home.test.ts`, `config-health.test.ts`, `overview.test.ts` or `core.test.ts` fails after a
  step. The read models must return what they returned; do not edit those tests.
- Test 2 shows the new series differing from the plain definition on any bucket.
- `getDashboard` turns out to be called inside a transaction somewhere (a new caller since planning). Concurrent
  queries on one transaction client are not allowed here; report it.
- `loading.tsx` cannot be built without reading data (for example a wrapper turns out to be async).
- `pnpm build` fails for a reason that is not in a file this plan touched.

## Merge note

Wave 3. Plan 012 (wave 2) already changed the resource loading on the organization and dashboard pages; this
plan touches the same two files in different places (the `getDashboard` call, the redirect, the `TopBar`
children). Plan 017 (wave 4) edits `getDashboard`'s layout parsing and plan 021 adds a restore function to
`dashboards.ts`; both come after this plan. Plan 022 reads `getDashboard`'s health data over MCP and relies on
the shape staying as listed above.

## Deploy notes

None. No schema change and no setting.

## Maintenance notes

- `uptime_check` reads are deliberately untouched. Home runs about six passes over that table per render
  (`getUptime` three, `getOrgHealthRollup` one, `getResourceHealthContext` two over a fixed 90 days). It costs
  nothing while only the demo seed writes checks. Plan 026 designs the real checker together with retention and
  a daily rollup, and those read models should move to the rollup then.
- `getDashboard` now issues up to six queries at once. If someone later calls it inside a transaction it will
  misbehave; the comment added in step 4 says so.
- The loading skeleton is generic. A route can add its own `loading.tsx` later for a closer match.
- If incident volume grows, `getIssues` still loads every incident in the window; the next step would be to
  compute the series in SQL.
