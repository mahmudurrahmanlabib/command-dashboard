# Plan 011: "Run rules" is authorized in core and runs only over the caller's connections

> **Executor instructions**: Read `plans/EXECUTOR.md` first. Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the next step. If anything in the
> "STOP conditions" section occurs, stop and report; do not improvise. When done, update the status row for this
> plan in `plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 4ed936b..HEAD -- packages/core/src/rules.ts apps/web/src/app/actions.ts`
> Both files are expected to have changed: plan 004 moved the action wrapper into `apps/web/src/lib/action.ts`,
> and plan 005 changed the assignment loop in `runRules` (it now uses `.returning()` and skips resources it did
> not place). Read both files as they are now. Stop only if `runRulesAction` or `runRules` is gone, or
> `runRulesAction` no longer does the permission check itself.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: plans/004, plans/005
- **Category**: security
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

The "Run rules now" button places unassigned resources using the rules people have approved. Two things are
wrong with how it is authorized. First, the permission check lives in the web layer; the rule of this codebase
is that every authorization decision lives in `packages/core`, so that the UI, a future API and MCP cannot
drift apart. Second, the check only asks "does this person manage at least one connection?" and then runs
**every** rule over **every** connection's unassigned resources, across all organizations. Someone who manages
one team's Docker host triggers placement for provider accounts they cannot even see, and the audit trail
records the run as "system" with nobody's name on it. After this plan, core decides who may run rules, the run
covers only the connections the caller manages, and the audit trail names the person.

## Current state

Files:

- `apps/web/src/app/actions.ts` — `runRulesAction`.
- `packages/core/src/rules.ts` — `runRules`.
- `packages/core/src/authz.ts` — `AuthContext`. Read only.
- Callers of the action (read only): `apps/web/src/components/admin/run-rules-button.tsx` (Rules page) and
  `RunRulesButton` in `apps/web/src/components/review-actions.tsx` (Unassigned page). Both read
  `res.data?.assigned`.

The action at planning time (`apps/web/src/app/actions.ts:109-117`):

```ts
export async function runRulesAction() {
  return attempt(async () => {
    const { ctx, db } = await requireContext();
    if (!ctx.connectionIdsForUnassigned().length) throw new CommandError("forbidden", "You don't manage any connections");
    const result = await runRules(db, {});
    revalidatePath("/inbox");
    return result;
  });
}
```

`runRules` at planning time (`packages/core/src/rules.ts:100-123`; plan 005 changed the loop that follows):

```ts
export async function runRules(db: Tx, opts: { connectionId?: string; ruleIds?: string[] } = {}) {
  const rules = await db.select().from(schema.rule).where(eq(schema.rule.enabled, true))
    .orderBy(asc(schema.rule.priority), asc(schema.rule.createdAt));
  ...
  const conditions = [isNull(schema.resource.organizationId)];
  if (opts.connectionId) conditions.push(eq(schema.resource.connectionId, opts.connectionId));
  const unassigned = await db.select({ ... }).from(schema.resource).where(and(...conditions));
```

Each placement is audited as the system (`rules.ts:140-148` at planning time):

```ts
    await recordAudit(db, {
      via: "system",
      organizationId: hit.rule.organizationId,
      action: "resource.assigned_by_rule",
      targetType: "resource",
      targetId: res.id,
      result: "success",
      details: { ruleId: hit.rule.id, productId: hit.rule.productId },
    });
```

`runRules` has two other callers, both system runs that must keep working unchanged:
`packages/core/src/connectors.ts:158` (`runRules(tx, { connectionId })` after a sync) and
`packages/core/src/changesets/apply.ts:196` (`runRules(tx, { ruleIds: created.rule })` after an approval).

What `AuthContext` offers (`packages/core/src/authz.ts:178-185`):

```ts
  connectionIdsForUnassigned(): string[] {
    if (this.principal.via === "mcp" && !this.hasScope("resource:organize")) return [];
    return [...this.managedConnectionIds];
  }
  canManageConnection(connectionId: string | null): boolean {
    return connectionId !== null && this.connectionIdsForUnassigned().includes(connectionId);
  }
```

A connection is "managed" by people who hold `connection:manage` in its owner organization, or by instance
admins when it has no owner (`authz.ts:127-136`).

The pattern for "people only, not AI clients" already exists in `assignResources`
(`packages/core/src/organize.ts`, start of the function):

```ts
  if (ctx.principal.via === "mcp") {
    throw new CommandError("forbidden", "AI clients propose assignments as a change set. A person approves them in Command");
  }
```

Who reads the placement audit events: `packages/core/src/catalog-views.ts` (two places, both keyed on
`action === "resource.assigned_by_rule"` and `details.ruleId`; neither reads the actor). A rule only ever
matches resources of its own connection (`ruleMatches`, `rules.ts:69-70`), so limiting the **resources** to the
caller's connections is enough; rules need no extra filter.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Typecheck | `pnpm typecheck` | exit 0 |
| The new test file | `pnpm --filter @command/core exec vitest run test/run-rules-authz.test.ts` | all pass |
| All core tests | `pnpm test` | all pass |
| Web unit tests (from plan 001) | `pnpm --filter @command/web test` | all pass |

## Scope

**In scope**:

- `packages/core/src/rules.ts` (extend `runRules` options; add `runRulesFor`)
- `apps/web/src/app/actions.ts` (`runRulesAction` and its imports only)
- `packages/core/test/run-rules-authz.test.ts` (create)

**Out of scope** (do NOT touch):

- `connectors.ts` and `changesets/apply.ts`: their `runRules` calls stay as they are and stay `via: "system"`.
- The two button components and the pages that decide whether to show them.
- The matching logic (`ruleMatches`, `readFact`, `ruleMatchSchema`) and rule priority order.
- Pausing or deleting rules: plan 020.
- Any MCP tool. AI clients do not get a way to run rules.

## Git workflow

- Branch `improve/011-run-rules-authorized-in-core` from `improve/integration`, own worktree.
- One commit, one plain sentence, for example
  `Run rules is authorized in core and covers only the caller's connections`.
- Never push.

## Steps

### Step 1: Write the tests first

Create `packages/core/test/run-rules-authz.test.ts`, modeled on `packages/core/test/overview.test.ts`
(`createDb(TEST_DB_URL)`, a `ui(userId, isInstanceAdmin)` helper, `pool.end()` in `afterAll`). Id prefix `rr`.
Seed:

- users `usr_rrowner` (owner of organization `org_rra`), `usr_rrviewer` (viewer of `org_rra`),
  `usr_rradmin` (instance admin, `role: "admin"`, member of nothing);
- connection `con_rrowned…` with `ownerOrganizationId: org_rra`, and connection `con_rrshared…` with no owner;
- on each connection, one unassigned resource whose metadata matches a rule
  (`metadata: { docker: { host: "rr-host" } }` and `{ cloudflare: { accountId: "rr-acct" } }`);
- one enabled rule per connection that sends matches to `org_rra` (row shape: `overview.test.ts:53-61`).

Tests:

1. **"places only the resources of connections the caller manages"**: `runRulesFor(db, ownerCtx)` returns
   `{ assigned: 1 }`; the owned connection's resource now has `organizationId = org_rra` and
   `assignedVia = "rule"`; the shared connection's resource still has `organizationId = null`.
2. **"names the person in the audit trail"**: the `resource.assigned_by_rule` audit row for that resource has
   `actorUserId = usr_rrowner` and `via = "ui"`, and one `rules.run` row exists with `actorUserId = usr_rrowner`
   and `details.assigned = 1`.
3. **"refuses someone who manages no connection"**: `runRulesFor(db, viewerCtx)` rejects with
   `{ code: "forbidden" }` and changes nothing.
4. **"refuses an AI client"**: a principal with `via: "mcp"`, every scope, for `usr_rrowner` → rejects with
   `{ code: "forbidden" }`.
5. **"an instance admin runs the shared connection's rules"**: `runRulesFor(db, adminCtx)` places the shared
   connection's resource. Do not assert the exact `assigned` number here: an instance admin manages every
   ownerless connection in the shared test database, including other test files' leftovers.
6. **"a system run is still recorded as the system"**: reset one resource to unassigned, call
   `runRules(db, { connectionId })` directly, and expect its new audit row to have `via = "system"` and no actor.

Filter every audit query by your own resource ids.

**Verify**: `pnpm --filter @command/core exec vitest run test/run-rules-authz.test.ts` → fails to compile or
fails, because `runRulesFor` does not exist.

### Step 2: Extend `runRules`

Change the options type to

```ts
opts: { connectionId?: string; connectionIds?: string[]; ruleIds?: string[]; actor?: { userId: string; via: "ui" | "api" } } = {}
```

- When `connectionIds` is given and empty, return `{ assigned: 0 }` at once (never build `inArray` with an
  empty list, and never fall through to "all connections").
- When `connectionIds` is given, add `inArray(schema.resource.connectionId, opts.connectionIds)` to the
  conditions (import `inArray` from `drizzle-orm`). `connectionId` keeps working as today.
- In the placement audit event use `actorUserId: opts.actor?.userId` and `via: opts.actor?.via ?? "system"`.
  Leave `action`, `details` and everything plan 005 put in the loop as they are.

**Verify**: `pnpm typecheck` → exit 0. `pnpm test` → the existing tests still pass (system runs unchanged).

### Step 3: Add `runRulesFor`

In `rules.ts`, below `runRules`. Import `AuthContext` as a type from `./authz` and `CommandError` from
`./errors`.

```ts
/**
 * A person runs the rules now, instead of waiting for the next sync. Only over the
 * connections they manage. AI clients can't: they propose rules, people run them.
 */
export async function runRulesFor(db: Tx, ctx: AuthContext) {
  if (ctx.principal.via === "mcp") throw new CommandError("forbidden", "Rules are run by a person in Command, not by an AI client");
  const connectionIds = ctx.connectionIdsForUnassigned();
  if (!connectionIds.length) throw new CommandError("forbidden", "You don't manage any connections");
  const actor = { userId: ctx.principal.userId, via: ctx.principal.via === "api" ? ("api" as const) : ("ui" as const) };
  const result = await runRules(db, { connectionIds, actor });
  await recordAudit(db, { actorUserId: actor.userId, via: actor.via, action: "rules.run", result: "success", details: { assigned: result.assigned, connections: connectionIds.length } });
  return result;
}
```

`packages/core/src/index.ts` already re-exports everything from `./rules`; no export change is needed. Check
that `rules.ts` importing a type from `authz.ts` creates no runtime import cycle (`import type` is erased).

**Verify**: `pnpm --filter @command/core exec vitest run test/run-rules-authz.test.ts` → all six pass.

### Step 4: Make the action a thin call

`runRulesAction` becomes:

```ts
export async function runRulesAction() {
  return attempt(async () => {
    const { ctx, db } = await requireContext();
    const result = await runRulesFor(db, ctx);
    revalidatePath("/inbox");
    return result;
  });
}
```

Replace `runRules` with `runRulesFor` in the import from `@command/core`. Remove `CommandError` from the import
only if nothing else in the file uses it (at planning time the logo actions do).

**Verify**: `pnpm typecheck` → exit 0.
`grep -rn "connectionIdsForUnassigned\|runRules(" apps/web/src` → no match.

### Step 5: Full check

**Verify**: `pnpm typecheck && pnpm test && pnpm --filter @command/web test` → all exit 0.

## Test plan

New file `packages/core/test/run-rules-authz.test.ts`, six tests (Step 1). Test 1 is the regression test for
the cross-connection run; test 3 for the check now living in core; test 6 guards the two system callers.

## Done criteria

- [ ] `pnpm typecheck` exits 0
- [ ] `pnpm test` exits 0 with six new tests passing
- [ ] `grep -rn "connectionIdsForUnassigned" apps/web/src` returns nothing
- [ ] `grep -n "export async function runRulesFor" packages/core/src/rules.ts` shows one match
- [ ] `git status` shows only the three in-scope files (plus `plans/README.md`)
- [ ] `plans/README.md` status row updated

## STOP conditions

- `runRulesAction` already calls a core function that takes `ctx` (someone did this work).
- `runRules`'s loop does not contain plan 005's `.returning()` check: plan 005 is not merged; this plan must
  not run first.
- A caller other than the three named above passes options to `runRules` in a way the new type breaks.
- Making a test pass would need `runRulesFor` to accept `via: "mcp"`. It must not.

## Merge note

Plan 020 (wave 4) adds pause and delete to `rules.ts`, and plan 023 (wave 4) calls `runRules` from the sync
runtime. Both come after this plan. Plan 004 must already be merged (it owns the `attempt` import in
`actions.ts`).

## Deploy notes

None. Behavior change worth telling users: "Run rules now" places only what the person who pressed it manages.
An instance admin still covers shared connections.

## Maintenance notes

- Any future way to trigger rules by hand (an API route, a CLI command) must call `runRulesFor`, never
  `runRules` directly. `runRules` is for system runs inside a sync or an approval.
- `rules.run` is a new audit action. If an activity view ever lists audit actions by name, add it there.
- Reviewers: check the empty-`connectionIds` early return. Without it an empty list would mean "no filter".
