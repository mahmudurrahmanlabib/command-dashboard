# Plan 005: Change sets apply, reject and retry correctly under every ordering

> **Executor instructions**: Read `plans/EXECUTOR.md` first. Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the next step. If anything in the
> "STOP conditions" section occurs, stop and report; do not improvise. When done, update the status row for this
> plan in `plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 4ed936b..HEAD -- packages/core/src/changesets/validate.ts packages/core/src/changesets/apply.ts packages/core/src/rules.ts`
> If any of these changed, compare the "Current state" excerpts against the live code (match by content, not
> line number). A real mismatch is a STOP condition.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: MED (the approval path is the product's core write path; every change is small and tested)
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

A change set is how an AI client changes anything in Command: it proposes typed operations, a person approves,
and the operations apply in one transaction. Four defects make that path wrong in specific orderings:

1. A change set with **two updates to the same dashboard** (rename, then re-lay-out) is accepted as pending and
   then can never apply: approval always ends in `conflict`, and proposing it again gives the same result.
2. **Reject racing approve**: when both run at once and approve wins, reject still reports success and writes a
   "rejected" audit record for a change set that was applied.
3. **A retried proposal** with the same idempotency key, sent while the first is still validating, fails with an
   internal error instead of returning the first one. Retries are what the key exists for.
4. **A rule run** counts and audits a placement even when a person assigned that resource a moment earlier and
   the rule's update changed nothing. The activity feed then says a rule placed it.

## Current state

Files:

- `packages/core/src/changesets/validate.ts` — `validateOperations` simulates the operations in order. Runs at
  proposal time and again inside the approval transaction.
- `packages/core/src/changesets/apply.ts` — `proposeChangeSet`, `rejectChangeSet`, `approveChangeSet`,
  `executeOperations`.
- `packages/core/src/rules.ts` — `runRules`.
- `packages/db/src/schema/command.ts` — the `change_set` table. Read only.

**Defect 1.** Validation keeps a simulated state per dashboard (`validate.ts:128`):

```ts
  const dashboardState = new Map(dashboards.map((d) => [d.id, { ...d, isNew: false }]));
```

and checks the base revision for every update of an existing dashboard (`validate.ts:274-280`), then stores the
new layout without recording that the dashboard was updated (`:296`):

```ts
        if (!d.isNew) {
          if (op.baseRevision === undefined) fail(i, `baseRevision is required. The dashboard is at revision ${d.revision}`);
          else if (op.baseRevision !== d.revision) {
            fail(i, `Conflict: the dashboard is now at revision ${d.revision}, not ${op.baseRevision}. Fetch it again and redo the change`);
            report.detail = { conflict: true, currentRevision: d.revision };
          }
        }
        ...
        if (newLayout) dashboardState.set(d.id, { ...d, layout: newLayout });
```

Apply re-reads the row, which the first update already moved to the next revision (`apply.ts:330-342`):

```ts
        const [current] = await tx.select().from(schema.dashboard).where(eq(schema.dashboard.id, op.dashboardId)).for("update");
        if (!current) throw new ApplyConflict("Dashboard disappeared");
        const createdHere = created.dashboard.includes(op.dashboardId);
        if (!createdHere && op.baseRevision !== current.revision) throw new ApplyConflict(`Dashboard is at revision ${current.revision}`);
        ...
          .where(and(eq(schema.dashboard.id, current.id), eq(schema.dashboard.revision, current.revision)))
          .returning({ id: schema.dashboard.id });
        if (!updated.length) throw new ApplyConflict("Dashboard changed during apply");
```

So two updates with the same `baseRevision` pass validation and the second always throws at apply. A second
update that names `baseRevision + 1` fails validation instead. No ordering works.

**Defect 2.** `rejectChangeSet` (`apply.ts:130-146`):

```ts
  const cs = await getChangeSet(db, reviewer, id);
  if (cs.status !== "pending") throw new CommandError("conflict", `This change set is already ${cs.status}`);
  await db
    .update(schema.changeSet)
    .set({ status: "rejected", reviewedByUserId: reviewer.principal.userId, reviewedAt: new Date(), result: { reason: reason ?? null } })
    .where(and(eq(schema.changeSet.id, id), eq(schema.changeSet.status, "pending")));
  await recordAudit(db, { ... action: "changeset.rejected", ... result: "success", details: { reason } });
```

The read is unlocked, the update's row count is ignored, and the audit is unconditional. Approval locks the row
(`apply.ts:181`), so a concurrent reject's update waits, then matches nothing. The fallback after a failed apply
(`apply.ts:216-221`) has no status guard at all:

```ts
    if (e instanceof ApplyConflict) {
      await db
        .update(schema.changeSet)
        .set({ status: "conflict", ... })
        .where(eq(schema.changeSet.id, id));
```

**Defect 3.** `proposeChangeSet` (`apply.ts:58-64`, insert at `:76-92`) looks for an existing row, validates
(several queries), then inserts with no conflict handling. The index it would hit is partial
(`packages/db/src/schema/command.ts`, table `change_set`):

```ts
    uniqueIndex("change_set_idempotency_uq")
      .on(t.createdByUserId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
```

**Defect 4.** `runRules` (`rules.ts:125-151`): the update is guarded by `organizationId is null`, but the audit
and the counter run whether or not a row changed:

```ts
    await db.update(schema.resource).set({ ... assignedVia: "rule", ... })
      .where(and(eq(schema.resource.id, res.id), isNull(schema.resource.organizationId)));
    await recordAudit(db, { via: "system", ... action: "resource.assigned_by_rule", ... });
    assigned++;
```

Conventions: `CommandError("conflict", …)` for "already handled"; `recordAudit` for every decision; tests are
integration tests against the test database (see `packages/core/test/core.test.ts:126-240` for the existing
change-set tests and its `ui()`, `ai()` and `ctxFor()` helpers; copy those helpers into the new file).

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Typecheck | `pnpm typecheck` | exit 0 |
| The new test file | `pnpm --filter @command/core exec vitest run test/changeset-orderings.test.ts` | all pass |
| All core tests | `pnpm test` | 69 baseline tests plus the new ones, all pass |

## Scope

**In scope**:

- `packages/core/src/changesets/validate.ts` (the `update_dashboard` case and the `dashboardState` map only)
- `packages/core/src/changesets/apply.ts` (`proposeChangeSet`, `rejectChangeSet`, the `ApplyConflict` fallback in
  `approveChangeSet`, the `update_dashboard` case in `executeOperations`)
- `packages/core/src/rules.ts` (the assignment loop in `runRules` only)
- `packages/core/test/changeset-orderings.test.ts` (create)

**Out of scope** (do NOT touch):

- `listChangeSets`, `getChangeSet` and `canSee` in `apply.ts`: plan 012 rewrites them.
- The `create_product` case in `validate.ts` and `apply.ts`: plan 013.
- The approval policy (only the proposer's owner may approve) and `assertHumanReviewer`. Never loosen either.
- The signature of `runRules`: plan 011 extends its options later.
- The database schema. No migration is needed.
- Existing test files. Add a new file.

## Git workflow

- Branch `improve/005-change-sets-apply-reject-retry` from `improve/integration`, own worktree.
- Commit per defect once its test is green, one plain sentence each, for example
  `A change set may update the same dashboard twice`.
- Never push.

## Steps

### Step 1: Write the tests first, and watch them fail

Create `packages/core/test/changeset-orderings.test.ts`, modeled on `packages/core/test/core.test.ts` (same
imports from `../src/index` and `./setup`, `createDb(TEST_DB_URL)` in `beforeAll`, `pool.end()` in `afterAll`).
Use the id prefix `co` for everything (`usr_coadmin`, `org_coa`, `con_coshared000000000`, `dsh_co…`). Seed: one
instance-admin user who owns one organization, one workspace, one dashboard at revision 1 with one section and
one `markdown` widget (`config: { text: "x" }`), one ownerless connection, and one product in the organization.

Tests (names are sentences):

1. **"applies two updates to the same dashboard in one change set"**: propose with an AI principal two
   `update_dashboard` operations on the dashboard, both with `baseRevision: 1`: the first sets `title`, the
   second sends a full `layout` with two widgets. Expect status `pending`; approve as the human; expect
   `status: "applied"`, the dashboard at revision 3 with the new title and two widgets, and two new
   `dashboard_version` rows (revisions 2 and 3) for that dashboard.
2. **"still conflicts when someone else edited the dashboard first"**: propose one update with a stale
   `baseRevision`; expect status `invalid` or a `conflict` detail exactly as today (this guards against
   over-relaxing the check).
3. **"a reject that loses to an approval reports a conflict and leaves no rejection record"**. Deterministic
   setup, no reliance on scheduling luck:

   ```ts
   let outcome: unknown;
   await db.transaction(async (tx) => {
     await tx.select().from(schema.changeSet).where(eq(schema.changeSet.id, cs.id)).for("update");
     const rejecting = rejectChangeSet(db, human, cs.id, "no").then(() => "resolved", (e) => e);
     await new Promise((r) => setTimeout(r, 200));           // let it reach its blocked UPDATE
     await tx.update(schema.changeSet).set({ status: "applied" }).where(eq(schema.changeSet.id, cs.id));
     outcome = rejecting;
   });
   expect(await outcome).toMatchObject({ code: "conflict" });
   ```

   Then assert no `audit_event` row exists with `action = "changeset.rejected"` and `targetId = cs.id`, and the
   row's status is `applied`. (`db` is the pool, so the reject runs on another connection and blocks on the row
   lock held by `tx`. Whatever the timing, the fixed code ends in `conflict`.)
4. **"two proposals with one idempotency key become one change set"**:
   `await Promise.all([proposeChangeSet(db, aiCtx, p), proposeChangeSet(db, aiCtx, p)])` with the same key.
   Expect both to resolve with the same `id`, exactly one with `deduplicated: false`, and exactly one row in
   `change_set` for that user and key.
5. **"a rule run counts only the resources it actually placed"**: two unassigned resources on the connection
   with metadata that one enabled rule (inserted directly into `schema.rule`, see
   `packages/core/test/overview.test.ts:53-61` for the row shape) matches. Then:

   ```ts
   let running: Promise<{ assigned: number }>;
   await db.transaction(async (tx) => {
     await tx.update(schema.resource).set({ organizationId: ids.org, assignedVia: "manual" }).where(eq(schema.resource.id, ids.r1));
     running = runRules(db, { ruleIds: [ids.rule] });
     await new Promise((r) => setTimeout(r, 200));
   });
   expect((await running!).assigned).toBe(1);
   ```

   Then assert `r1` still has `assignedVia = "manual"`, `r2` has `assignedVia = "rule"`, and there is no
   `resource.assigned_by_rule` audit row for `r1`.

**Verify**: `pnpm --filter @command/core exec vitest run test/changeset-orderings.test.ts` → tests 1, 3, 4 and 5
fail, test 2 passes. If test 1, 3, 4 or 5 passes before any fix, stop and re-read it: it is not exercising the
defect.

### Step 2: Let a change set update one dashboard more than once

`validate.ts`: add a field to the simulated state, for example `updatedHere: boolean` (false for loaded and for
new dashboards). In the `update_dashboard` case, run the `baseRevision` checks only when
`!d.isNew && !d.updatedHere`. At the end of the case always store the state back with `updatedHere: true`
(today it is stored only when there is a new layout).

`apply.ts`, `executeOperations`: keep a `Set<string>` of dashboard ids updated in this run next to `created`.
Change the guard to skip the comparison for dashboards created **or already updated** in this change set, and
add the id to the set after a successful update. The compare-and-swap on `revision` in the `UPDATE … WHERE`
stays exactly as it is: it is what still catches an outside edit.

**Verify**: test 1 and test 2 pass. `pnpm --filter @command/core exec vitest run test/core.test.ts` → all pass
(the existing "detects a concurrent dashboard edit" test must still end in `conflict`).

### Step 3: Make reject atomic

`rejectChangeSet`: add `.returning({ id: schema.changeSet.id })` to the update. If nothing came back, throw
`new CommandError("conflict", "This change set was already handled")`. Write the audit event only after a row
was changed. Keep the earlier `getChangeSet` call: it is the visibility check.

`approveChangeSet`: in the `ApplyConflict` fallback add `eq(schema.changeSet.status, "pending")` to the `where`
(use `and(...)`).

**Verify**: test 3 passes.

### Step 4: Make the idempotency key race-safe

`proposeChangeSet`: add `.onConflictDoNothing()` (no target) to the insert, before `.returning()`. With no
target PostgreSQL skips the row on any unique violation; the id is freshly generated, so the only unique index a
proposal can collide with is `change_set_idempotency_uq`. A targeted form would have to repeat the partial
index's predicate and gains nothing here. When `returning()` yields no row: select the existing row by
`(createdByUserId, idempotencyKey)` and return `{ ...toView(existing), deduplicated: true }` **without** writing
the `changeset.proposed` audit event. If that select also finds nothing, throw the original situation as
`new CommandError("conflict", "Couldn't save this proposal. Try again.")`.

**Verify**: test 4 passes. The existing idempotency assertion in `core.test.ts:152-154` still passes.

### Step 5: Count and audit only real rule placements

`runRules`: add `.returning({ id: schema.resource.id })` to the update inside the loop. When it returns no row,
`continue` before the audit and the counter.

**Verify**: test 5 passes.

### Step 6: Full check

**Verify**: `pnpm typecheck && pnpm test` → exit 0; `Test Files 10 passed`, 69 baseline tests plus 5 new.

## Test plan

New file `packages/core/test/changeset-orderings.test.ts` with the five tests in Step 1. Tests 3 and 5 hold a
row lock in a transaction on one pool connection while the code under test runs on another; that is what makes
them deterministic. Do not replace them with "run both and hope" versions.

## Done criteria

- [ ] `pnpm typecheck` exits 0
- [ ] `pnpm test` exits 0 with 74 or more tests, all passing
- [ ] `grep -n "onConflictDoNothing" packages/core/src/changesets/apply.ts` shows one match
- [ ] `grep -c "returning" packages/core/src/rules.ts` is at least 1
- [ ] `git status` shows only the four in-scope files (plus `plans/README.md`)
- [ ] `plans/README.md` status row updated

## STOP conditions

- The `update_dashboard` case in `validate.ts` or `apply.ts` no longer matches the excerpts.
- Making test 1 pass seems to need removing or weakening the `WHERE revision = …` compare-and-swap. It does not;
  stop rather than remove it.
- `core.test.ts` "detects a concurrent dashboard edit between proposal and approval" starts failing.
- `onConflictDoNothing()` without a target is rejected by the installed drizzle-orm (0.45.4 declares
  `onConflictDoNothing(config?: { target?; where? })` in `pg-core/query-builders/insert.d.ts`).
- Test 3 or 5 hangs: that means the code under test ran on the transaction's own connection. Check that the
  call uses `db` (the pool), not `tx`.

## Merge note

Plans 011, 012, 013 and 017 edit other functions in these three files after this plan is merged (see
`plans/README.md`). Plan 009 (same wave) only adds test files. Merge this plan in number order.

## Deploy notes

None. No schema change, no setting.

## Maintenance notes

- The `updatedHere` rule means a later update in one change set is applied on top of the earlier one without a
  second base-revision check. If per-operation partial layouts are ever added, revisit it.
- If a non-idempotency unique index is ever added to `change_set`, the untargeted `onConflictDoNothing()` would
  hide its violations; switch to the targeted form with the predicate then.
- Reviewers: confirm the audit event for a rejection is inside the "row changed" branch, and that the fallback
  update cannot overwrite a status another request just wrote.
