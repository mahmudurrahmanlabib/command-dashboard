# Plan 012: Lists and counts are complete, and change-set visibility is decided in SQL

> **Executor instructions**: Read `plans/EXECUTOR.md` first. Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the next step. If anything in the
> "STOP conditions" section occurs, stop and report. When done, update this plan's row in `plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 4ed936b..HEAD -- packages/core/src/changesets/apply.ts packages/core/src/catalog-views.ts packages/core/src/admin.ts packages/core/src/home.ts packages/core/src/organize.ts "apps/web/src/app/(app)/o/[orgId]/page.tsx" "apps/web/src/app/(app)/d/[dashboardId]/page.tsx" apps/web/src/components/dashboard/canvas.tsx apps/web/src/components/dashboard/widgets.tsx`
> Plans 005, 006, 007 and 008 land before this one and edit some of these files, so a diff is expected. Compare
> the "Current state" excerpts with the live code by content. Stop only if the code a step describes is gone.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: MED (the change-set part is an authorization rule moving from JavaScript to SQL)
- **Depends on**: 005, 007, 008
- **Category**: bug
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

Several screens load a fixed number of rows and then count or filter what they loaded, so they are quietly wrong
once an install grows:

- Change sets ("proposals") are read as the 200 newest in the whole instance and only then filtered to what the
  viewer may see. When other people have 200 newer ones, your own pending proposal disappears from Review, the
  inbox, Home and the sidebar count.
- The organization page and the dashboard page load 200 resources. Product cards built from those say "None yet"
  for a product whose resources sort after the first 200, and the "Add widget" picker cannot reach them.
- The Unassigned inbox loads 500 rows and reports the number it loaded as the total, so the inbox says "500"
  while the sidebar shows the real count, and a rule's "matches now" preview undercounts.

Two helpers also check change-set visibility one id at a time (up to about 100 single-row queries on a product
page), and one of them treats any database error as "not visible".

After this plan the visibility rule is one SQL condition used everywhere, totals come from `count(*)`, and every
list that is still capped says so on screen.

## Current state

### Change-set visibility — `packages/core/src/changesets/apply.ts`

`:107-127` (line numbers at `4ed936b`):

```ts
export async function getChangeSet(db: Tx, ctx: AuthContext, id: string): Promise<ChangeSetView> {
  const [row] = await db.select().from(schema.changeSet).where(eq(schema.changeSet.id, id));
  if (!row || !canSee(ctx, row)) throw notFound("Change set");
  return toView(row);
}

export async function listChangeSets(db: Tx, ctx: AuthContext, opts: { status?: string; limit?: number } = {}) {
  const rows = await db
    .select()
    .from(schema.changeSet)
    .where(opts.status ? eq(schema.changeSet.status, opts.status as never) : undefined)
    .orderBy(sql`${schema.changeSet.createdAt} desc`)
    .limit(200);
  return rows.filter((r) => canSee(ctx, r)).slice(0, opts.limit ?? 50).map(toView);
}

function canSee(ctx: AuthContext, row: typeof schema.changeSet.$inferSelect) {
  if (row.createdByUserId === ctx.principal.userId) return true;
  if (ctx.principal.via === "mcp") return false;
  return row.organizationIds.length > 0 && row.organizationIds.every((o) => ctx.can("changeset:review", o));
}
```

`toView` (`:38-51`) uses `id, title, summary, status, createdAt, createdVia, createdByUserId, createdByClientId,
validation, result`. It does not use `operations`. `approveChangeSet` also calls `canSee` on a row it has loaded;
leave that call as it is.

The column is `organizationIds: text("organization_ids").array()` (`packages/db/src/schema/command.ts:339`).
`AuthContext.orgIdsWith(permission)` (`packages/core/src/authz.ts:169`) lists the organizations where the caller
holds a permission. `drizzle-orm` 0.45.4 exports `arrayContained(column, values)` (SQL `<@`); it **throws when
`values` is empty**.

Callers of `listChangeSets`: `overview.ts:136` and `:231`, `organize.ts:303` and `:469`, `home.ts:101`.

### Per-id loops

`packages/core/src/catalog-views.ts:118-131` (`visibleChangeSets`):

```ts
  const visible: string[] = [];
  for (const id of unique) {
    try {
      await getChangeSet(db, ctx, id);
      visible.push(id);
    } catch (e) {
      if (!(e instanceof CommandError && e.code === "not_found")) throw e;
    }
  }
  if (!visible.length) return out;
  const rows = await db.select().from(schema.changeSet).where(inArray(schema.changeSet.id, visible));
```

`packages/core/src/admin.ts:437-448` (in `listRuleDetails`), with a bare `catch`:

```ts
  const csVisible = new Map(
    await Promise.all(
      csRows.map(async (c) => {
        try {
          await getChangeSet(db, ctx, c.id);
          return [c.id, true] as const;
        } catch {
          return [c.id, false] as const;
        }
```

`packages/core/src/home.ts:100-106` (`getPendingByOrg`) lists, then re-reads the same rows for `operations`:

```ts
  const sets = await listChangeSets(db, ctx, { status: "pending", limit: 50 });
  if (!sets.length) return {};
  const rows = await db
    .select({ id: schema.changeSet.id, operations: schema.changeSet.operations })
    .from(schema.changeSet)
    .where(inArray(schema.changeSet.id, sets.map((s) => s.id)));
```

### Unassigned inbox — `packages/core/src/organize.ts`

`:111-120`:

```ts
async function loadUnassigned(db: Tx, ctx: AuthContext, limit = 500): Promise<InboxRow[]> {
  if (!ctx.connectionIdsForUnassigned().length) return [];
  return (await db
    .select(inboxColumns)
    .from(res)
    .where(and(visibleResourceCondition(ctx), isNull(res.organizationId)))
    .orderBy(res.displayName)
    .limit(limit)) as InboxRow[];
}
```

`getUnassignedInbox` returns `total: unassigned.length` and `createdToday: unassigned.filter(...)` (`:357-358`),
and the proposal's `left: unassigned.length - inInbox.length` (`:338`). `getChangeSetReview` loads the same capped
list (`:639`) and counts a pending rule's "matches now" from it (`:715`,
`const hits = unassigned.filter((r) => ruleMatches(match, r));`).

The inbox page shows the total at `apps/web/src/app/(app)/inbox/page.tsx:76` and passes it to
`components/organize/inbox-board.tsx` (`total` prop, used at `:111`).

### Organization and dashboard pages

`apps/web/src/app/(app)/o/[orgId]/page.tsx:38` and `:108`:

```ts
    searchResources(db, ctx, { organizationId: orgId, limit: 200 }),
...
                const items = resources.items.filter((r) => r.productId === p.id);
```

The same `resources.items` feeds the Resources table at the bottom of the page (name, type, product, address,
"Missing" chip), whose heading shows `resources.total`.

`apps/web/src/app/(app)/d/[dashboardId]/page.tsx:60`, `:73-76` and `:101`:

```ts
    searchResources(db, ctx, { organizationId: orgId, limit: 200 }),
...
  for (const r of resources.items) {
    if (r.productId) (productResources[r.productId] ??= []).push({ id: r.id, name: r.displayName, type: r.type, status: r.status });
  }
...
        orgResources={d.canEdit ? resources.items : []}
```

`searchResources` caps `limit` at 200 in its schema (`packages/core/src/catalog.ts:60`) and returns full rows
including `metadata`. The dashboard editor (`apps/web/src/components/dashboard/canvas.tsx`) uses `orgResources`
in two ways: `:69-73` merges them into the widget data so a widget added while editing can render, and the
`AddWidgetDialog` (`:376` on) lists every one in a `<Select>` (shortcut widget) and a checkbox list (link group).
The widgets read only `id`, `displayName`, `url` and `type` from a resource
(`components/dashboard/widgets.tsx`, `AppLinkCard`).

`listProducts` already returns an exact `resourceCount` per product (`catalog.ts:113`).

The existing "Showing N of M" pattern to copy is `apps/web/src/app/(app)/resources/page.tsx:136-140`:

```tsx
              <p className="m-0" style={{ color: "var(--muted)", fontSize: 13 }}>
                Showing {data.items.length} of {data.total}. Search or filter to narrow it down.
              </p>
```

## Commands you will need

| Purpose | Command | Expected |
|---|---|---|
| Typecheck | `pnpm typecheck` | exit 0 |
| New tests | `pnpm --filter @command/core exec vitest run test/complete-lists.test.ts` | all pass |
| All core tests | `pnpm test` | all pass |

## Scope

**In scope**:
- `packages/core/src/changesets/apply.ts` (`listChangeSets`, `getChangeSet`, a new exported condition, `ChangeSetView`)
- `packages/core/src/catalog-views.ts` (`visibleChangeSets`; a new `listOrganizationResources`)
- `packages/core/src/admin.ts` (the `csVisible` block in `listRuleDetails`)
- `packages/core/src/home.ts` (`getPendingByOrg`)
- `packages/core/src/organize.ts` (`loadUnassigned`, the totals in `getUnassignedInbox`, "matches now" in `getChangeSetReview`)
- `apps/web/src/app/(app)/o/[orgId]/page.tsx`, `apps/web/src/app/(app)/d/[dashboardId]/page.tsx`
- `apps/web/src/components/dashboard/canvas.tsx` (the `orgResources` prop type and `AddWidgetDialog`)
- `apps/web/src/components/dashboard/widgets.tsx` (prop types of the two link widgets only)
- `apps/web/src/app/(app)/inbox/page.tsx`, `apps/web/src/components/organize/inbox-board.tsx` (one note)
- `packages/core/test/complete-lists.test.ts` (create)

**Out of scope**:
- `approveChangeSet`, `rejectChangeSet`, `proposeChangeSet` (plan 005 owns them) and the JS `canSee` they use.
- `searchResources` and its 200 cap: the MCP tool `search_resources` depends on that contract.
- Query speed of `getDashboard`, the shell and Home: plan 016.
- The Resources page (`/resources`): already shows "Showing N of M".

## Git workflow

- Branch `improve/012-complete-lists-and-change-set-visibility` from `improve/integration`.
- Commit per step group, one plain sentence each, e.g. `Change-set visibility is one SQL condition, so nobody's own proposal drops off the list`.
- Do not push.

## Steps

### Step 1: `visibleChangeSetCondition(ctx)`

In `apply.ts`, export:

```ts
/** canSee as SQL: your own change sets, plus (for people, not AI clients) those whose every organization you may review. */
export function visibleChangeSetCondition(ctx: AuthContext): SQL {
  const mine = eq(schema.changeSet.createdByUserId, ctx.principal.userId);
  if (ctx.principal.via === "mcp") return mine;
  const reviewable = ctx.orgIdsWith("changeset:review");
  if (!reviewable.length) return mine;
  return or(mine, and(sql`cardinality(${schema.changeSet.organizationIds}) > 0`, arrayContained(schema.changeSet.organizationIds, reviewable)))!;
}
```

Keep `canSee` next to it with a comment that the two must agree. Then:

- `getChangeSet`: `where(and(eq(id), visibleChangeSetCondition(ctx)))`; no row → `notFound("Change set")`.
- `listChangeSets`: filter with the condition (and `status` when given), order by `createdAt` descending, and use
  `limit(opts.limit ?? 50)` as the real limit. Select an explicit column list: the ten columns `toView` reads.
  Add an option `includeOperations?: boolean`; when true also select `operations` and return it on the view
  (`ChangeSetView` gains `operations?: unknown[]`). Change `toView`'s parameter type to the picked columns.

**Verify**: `pnpm typecheck` → exit 0; `pnpm test` → all existing tests pass (they cover visibility in
`core.test.ts`, `organize.test.ts`, `overview.test.ts`, `home.test.ts`, `catalog-views.test.ts`).

### Step 2: Replace the per-id loops

- `catalog-views.ts` `visibleChangeSets`: one query,
  `where(and(inArray(schema.changeSet.id, unique), visibleChangeSetCondition(ctx)))`. Delete the loop and the
  second query. Remove the `getChangeSet` and `CommandError` imports if nothing else in the file uses them.
- `admin.ts`: leave the existing `csRows` query unfiltered (it must keep returning rows the viewer cannot see,
  because the rule still shows who approved it). Compute `csVisible` from one extra query:
  `select id … where inArray(id, csIds) AND visibleChangeSetCondition(ctx)`, and build the map from that set
  (`true` for ids it returned, `false` for the rest). Delete the `Promise.all` with the bare `catch`.
- `home.ts` `getPendingByOrg`: call `listChangeSets(db, ctx, { status: "pending", limit: 50, includeOperations: true })`
  and build `opsBySet` from the result. Delete the second query.

**Verify**: `grep -n "await getChangeSet" packages/core/src/catalog-views.ts packages/core/src/admin.ts` → no
matches; `pnpm test` → all pass.

### Step 3: Honest totals in the Unassigned inbox

In `organize.ts`:

- Add `countUnassigned(db, ctx)`: one query returning `total` (`count(*)`) and `createdToday`
  (`count(*) filter (where created_at >= $midnight)`), with the same `where` as `loadUnassigned`. Returns zeros
  when the caller manages no connection.
- `getUnassignedInbox`: `total` and `createdToday` come from `countUnassigned`; add `shown: unassigned.length` to
  the returned object and its type; the proposal's `left` becomes `total - inInbox.length`.
- `getChangeSetReview`: a pending rule's "matches now" must count every unassigned resource of that rule's
  connection. Add `loadUnassignedForMatching(db, ctx, connectionIds)` selecting only
  `id, displayName, type, connectionId, metadata`, no limit, `where and(visibleResourceCondition(ctx),
  isNull(res.organizationId), inArray(res.connectionId, connectionIds))`, and use its rows for
  `hits = … .filter((r) => ruleMatches(match, r))`. Pass the connection ids of the change set's `create_rule`
  operations that the caller manages (`ctx.canManageConnection`). The "left in Unassigned" list keeps using the
  capped `loadUnassigned`.

In the web layer, when `inbox.total > inbox.shown`, render under the board the same paragraph style as the
Resources page: `Showing {shown} of {total}. Search or filter to narrow it down.` Pass `shown` to `InboxBoard`
as a prop next to `total`.

**Verify**: `pnpm typecheck` → exit 0; `pnpm --filter @command/core exec vitest run test/organize.test.ts` → all pass.

### Step 4: The organization's resources, complete and lean

In `catalog-views.ts` add:

```ts
export type ResourceOption = Pick<ResourceRow, "id" | "type" | "displayName" | "url" | "status" | "productId">;
/** Every resource of one organization the viewer can see, without metadata: for product cards and pickers. */
export async function listOrganizationResources(db: Tx, ctx: AuthContext, organizationId: string, opts: { cap?: number } = {}): Promise<{ items: ResourceOption[]; total: number }>
```

`where and(visibleResourceCondition(ctx), eq(r.organizationId, organizationId))`, ordered by `displayName`,
`limit(opts.cap ?? 2000)`, plus a `count(*)` with the same `where`. An organization the caller cannot read
returns `{ items: [], total: 0 }` (the visibility condition already guarantees it).

Why a cap of 2000 and not server search: the picker needs the whole list to render widgets added during editing,
and the product's stated scale is thousands of resources per instance. A lean row is about six short fields.
Beyond the cap the screen says so (step 5) instead of hiding it.

**Verify**: `pnpm typecheck` → exit 0.

### Step 5: Use it on the two pages

`o/[orgId]/page.tsx`: replace the `searchResources` call with `listOrganizationResources(db, ctx, orgId)`.
Product cards: chips from `items.filter((r) => r.productId === p.id).slice(0, 5)`, and "+N more" from
`p.resourceCount - shownChips` (exact, from `listProducts`). "None yet" only when `p.resourceCount === 0` and
nothing is proposed. Resources table: first 200 of `items`; when `total > 200`, add under the table
`Showing 200 of {total}.` followed by a link `See all resources` to `/resources`, in the paragraph style quoted
above. The Resources page filters by the current-organization cookie (`getCurrentOrgId()` in
`resources/page.tsx`), which this page's `<OrgScope orgId={orgId} />` has just set, so the plain link lands on
this organization's list.

`d/[dashboardId]/page.tsx`: same replacement; build `productResources` from all `items`; pass
`orgResources={d.canEdit ? items : []}` and a new prop `orgResourceTotal={total}`.

`canvas.tsx`: `orgResources: ResourceOption[]`. In `AddWidgetDialog` add a text field above the resource choices
for the two resource-picking widget types, using the existing `Input` and `Label` from `@/components/ui/`:
filter `resources` by a case-insensitive match on `displayName`, render at most 50 matches, and under the list
show, in the dialog's existing hint style (`<p className="m-0 text-xs" style={{ color: "var(--faint)" }}>`),
`{matches} match. Showing the first 50; keep typing to narrow it down.` when more than 50 match, and
`Showing {resources.length} of {total} resources in this organization.` when `total > resources.length`.
A selected resource stays selected when the filter text changes.

`widgets.tsx`: the two link widgets take a `ResourceOption` where they took a `ResourceRow` (a `ResourceRow` is
assignable to it). In `canvas.tsx` the merged `data.resources` map may then hold either. Do not change
`WidgetData` in core.

**Verify**: `pnpm typecheck` → exit 0. `grep -n "limit: 200" "apps/web/src/app/(app)/o/[orgId]/page.tsx" "apps/web/src/app/(app)/d/[dashboardId]/page.tsx"` → no matches.

### Step 6: Tests

Create `packages/core/test/complete-lists.test.ts` (see Test plan).

**Verify**: `pnpm test` → all pass.

## Test plan

New file `packages/core/test/complete-lists.test.ts`, modeled on `packages/core/test/overview.test.ts`, id prefix
`cl`. Fixture: organizations A and B; `alice` (editor in A), `bob` (editor in A and B), `carol` (member in A),
`dana` (owner in B only); one ownerless connection managed by an instance admin `root`. Insert change-set rows
directly with `db.insert(schema.changeSet)` (copy the column set from `core.test.ts` or `home.test.ts`).

1. `it("keeps a person's own pending proposal visible behind 200 newer ones from other people")` — insert one
   pending change set by `alice` for organization A with an old `createdAt`, then 205 pending change sets by
   `dana` for organization B with newer dates. `listChangeSets(alice)` contains alice's id.
2. `it("lets a reviewer see a teammate's proposal only when they may review every organization it touches")` —
   a change set by `dana` with `organizationIds: [A, B]`: `bob` sees it, `alice` does not; `getChangeSet(alice)`
   rejects with `not_found`.
3. `it("shows nothing to a reviewer when a change set names no organization")` — `organizationIds: []` by `dana`:
   `bob` does not see it; `dana` does.
4. `it("shows an AI client only its own person's change sets")` — an MCP principal for `bob`
   (`{ userId, via: "mcp", scopes: new Set([...]) }`, copy the shape from `core.test.ts`) sees bob's own change
   set and not dana's `[A, B]` one.
5. `it("agrees with the old rule for members and viewers")` — `carol` sees only her own.
6. `it("returns operations only when asked")` — `listChangeSets(..., { includeOperations: true })` rows have
   `operations`; without the option they do not.
7. `it("reports the real Unassigned total when more exist than it loads")` — insert 505 unassigned resources on
   the ownerless connection; `getUnassignedInbox(root)` has `total` at least 505, `shown` 500, and
   `total > shown`. Compare against a `count(*)` restricted to this file's connection id rather than a literal.
8. `it("counts every match of a pending rule, not the first 500")` — a pending change set by `root` with a
   `create_rule` whose condition matches all 505 fixtures (give them a `metadata.docker.host` fact):
   `getChangeSetReview` reports `matches.count === 505`.
9. `it("lists an organization's resources past 200, without metadata")` — insert 230 resources in A:
   `listOrganizationResources(alice, A)` returns 230 items and `total` 230; no item has a `metadata` key;
   as `dana` (not in A) it returns `{ items: [], total: 0 }`.

## Done criteria

- [ ] `pnpm typecheck` exits 0
- [ ] `pnpm test` exits 0; `test/complete-lists.test.ts` exists with the 9 tests above passing
- [ ] `grep -n "\.limit(200)" packages/core/src/changesets/apply.ts` returns nothing
- [ ] `grep -rn "await getChangeSet" packages/core/src/catalog-views.ts packages/core/src/admin.ts` returns nothing
- [ ] `grep -n "total: unassigned.length" packages/core/src/organize.ts` returns nothing
- [ ] `git status` shows only the files in scope
- [ ] `plans/README.md` row for 012 updated

## STOP conditions

- Any existing visibility test changes its result after step 1 or 2 (`core.test.ts`, `organize.test.ts`,
  `home.test.ts`, `overview.test.ts`, `catalog-views.test.ts`, `admin.test.ts`). The SQL condition must return
  exactly what `canSee` returned. Do not adjust a test to fit.
- `arrayContained` on the `text[]` column does not typecheck or produces SQL that PostgreSQL rejects. Report the
  error text; do not hand-write a different rule.
- Plan 005 changed `listChangeSets`, `getChangeSet` or `canSee` beyond what the excerpts show.
- The dashboard editor needs a resource field outside `ResourceOption` to render a widget.
- A test needs more than about 30 seconds because of the 505-row fixtures: insert them in one multi-row insert.

## Merge note

Wave 2. **Merge 008 before 012**: both edit `catalog-views.ts`, `organize.ts` and `admin.ts` (008 the
proposer-label helpers such as `assistantName` call sites, 012 the queries named above). **Merge 013 after
012**: both touch `changesets/apply.ts` (013 only the reject reason). `canvas.tsx` is also edited by plan 006
(wave 1, the `save` function) and plan 017 (wave 4): keep this plan's edits to the props and `AddWidgetDialog`.

## Deploy notes

None. No schema change. People may see proposals in Review that were hidden behind the old 200-row window.

## Maintenance notes

- `visibleChangeSetCondition` and `canSee` state one rule twice. Decision D6 in `plans/README.md` (admins
  approving a teammate's proposal) would change both; test 2 to 5 above pin the current rule.
- `change_set` has an index on `status` only. If the table grows large, an index on
  `(created_by_user_id, created_at)` and a GIN index on `organization_ids` are the next step; measure first.
- `listOrganizationResources` is capped at 2000 per organization and says so on screen. If an organization
  outgrows it, the picker needs server-side search; the shape of `ResourceOption` is what that search should return.
- Plan 016 batches the dashboard page's other queries; it relies on `listChangeSets` no longer loading
  `operations` by default.
