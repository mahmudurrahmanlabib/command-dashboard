# Plan 020: A rule can be paused or removed, and a resource can go back to Unassigned

> **Executor instructions**: Read `plans/EXECUTOR.md` first. Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the next step. If anything in
> "STOP conditions" occurs, stop and report; do not improvise. When done, update this plan's row in
> `plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 4ed936b..HEAD -- packages/core/src/rules.ts packages/core/src/organize.ts packages/core/src/catalog-views.ts packages/core/src/admin.ts apps/web/src/app/actions.ts "apps/web/src/app/(app)/rules/page.tsx" "apps/web/src/app/(app)/resources/actions.ts" apps/web/src/components/catalog/catalog-dialogs.tsx`
> Plans 004, 005, 007, 008, 011 and 012 edit some of these files before you. That is expected: match the
> excerpts below **by content**, not by line number. Stop only if the code a step describes is gone.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: MED (changes who can undo a placement; adds the first way to delete a rule)
- **Depends on**: plans/011-*.md, plans/012-*.md
- **Category**: direction
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

Two mistakes in Command cannot be undone without editing the database. A rule that places resources wrongly
cannot be switched off or removed: the `enabled` column exists, the rule runner honors it and the Rules page
draws a "Paused" chip, but nothing can change it. A resource placed in the wrong organization can be moved to
another organization, but never back to Unassigned, so "I'm not sure yet" is not an option once something is
placed. Both gaps make people reluctant to approve AI-written rules, which is the product's core loop.

## Current state

**Rules.** `packages/db/src/schema/command.ts:366-385` (table `rule`): `organizationId` (not null),
`productId`, `match` (JSON), `priority`, `enabled boolean not null default true`, `changeSetId`.

- The only write to this table is the insert when an approved change set creates a rule:
  `packages/core/src/changesets/apply.ts` (`case "create_rule"`, `await tx.insert(schema.rule).values({ … })`).
- `packages/core/src/rules.ts:100-105` (`runRules`) reads only enabled rules:
  ```ts
  const rules = await db.select().from(schema.rule).where(eq(schema.rule.enabled, true))
    .orderBy(asc(schema.rule.priority), asc(schema.rule.createdAt));
  ```
- A change set may create a rule only when the proposer can organize the target organization **and** manages
  the rule's connection (`packages/core/src/changesets/validate.ts`, `case "create_rule"`):
  ```ts
  const err = permissionError("resource:organize", op.organizationId);
  …
  if (!conn || !ctx.canManageConnection(op.match.connectionId)) fail(i, `Connection ${op.match.connectionId} not found`);
  ```
  Pausing and removing must require the same two things.
- Visibility: `listRules` in `packages/core/src/overview.ts` shows rules of organizations where the viewer has
  `resource:read`. A rule the viewer cannot see must answer `not_found`.
- `resource.assigned_by_rule_id` (`packages/db/src/schema/command.ts:175`) is a plain `text` column with **no
  foreign key**. Deleting a rule therefore leaves that id on the resources it placed. Readers already cope:
  `visibleRules` in `packages/core/src/catalog-views.ts` looks rules up by id and simply finds none.
- The Rules page is `apps/web/src/app/(app)/rules/page.tsx`. `RuleCard` (a server component in that file) draws
  the chip: `{rule.enabled ? <Chip tone="ok" size="xs">On</Chip> : <Chip size="xs">Paused</Chip>}`. Its data
  comes from `listRuleDetails` in `packages/core/src/admin.ts`, which returns `{ rules: RuleDetail[]; canRun }`.

**Moving a resource.** `packages/core/src/organize.ts`, "Assigning by hand":

```ts
export const assignResourcesInput = z.object({
  resourceIds: z.array(z.string().startsWith("res_").max(40)).min(1).max(200),
  organizationId: z.string().min(1).max(64),
  productId: z.string().startsWith("prd_").max(40).nullable().optional(),
});
```

`assignResources` is human-only (`ctx.principal.via === "mcp"` is refused), runs in one transaction, locks the
rows `FOR UPDATE`, and sets `assignedVia: "manual", assignedByRuleId: null`. An organization is required.
`getMoveTargets` in `packages/core/src/catalog-views.ts` returns only organizations. The dialog is `MoveButton`
in `apps/web/src/components/catalog/catalog-dialogs.tsx`; the action is `moveResourceAction` in
`apps/web/src/app/(app)/resources/actions.ts`.

**What Unassigned means** (schema comment, `command.ts:169`): "Ownership. null = Unassigned (inbox), visible
only to people who manage the connection." `visibleResourceCondition` in `packages/core/src/authz.ts` shows an
unassigned resource only when its `connectionId` is one the viewer manages. So a resource **without a
connection** (typed by a person, or added by an AI) would become invisible to everyone if unassigned. It must
stay blocked.

**What rules do to an unassigned resource.** `runRules` claims every unassigned resource an enabled rule
matches, and it runs after each sync, after an approved change set that creates rules, and from "Run rules
now". A resource sent back to Unassigned is therefore placed again by any enabled rule that still matches it.
That is correct behavior (the rule says where it belongs); the dialog must say so.

**Dashboards.** A widget that points at a resource the viewer can no longer see renders
"This resource is unavailable or you can't access it." (`apps/web/src/components/dashboard/widgets.tsx`,
`Unavailable`). Saving a dashboard that still references a resource outside its organization is refused by
`assertLayoutRefsInOrg` in `packages/core/src/dashboards.ts`. Both already happen today when a resource moves
to another organization. This plan does not change either; the dialog warns about it.

**Conventions to copy.** A human-only core write with an audit event: `setAiAccess` in
`packages/core/src/orgs.ts:53-70`. A server action: `setAiAccessAction` in `apps/web/src/app/actions.ts` (after
plan 004 the shared wrapper `attempt` lives in `apps/web/src/lib/action.ts`; use it as the other actions do).
A small client button that calls an action, toasts and refreshes: `RunRulesButton` in
`apps/web/src/components/admin/run-rules-button.tsx`. A confirm dialog: the `Dialog` + `DialogHead` +
`Actions` structure of `MoveButton` (`catalog-dialogs.tsx`). A destructive button style: `className="pill sm bad"`
(`apps/web/src/components/sessions-list.tsx`).

## Commands you will need

| Purpose | Command | Expected |
|---|---|---|
| Typecheck | `pnpm typecheck` | exit 0 |
| This plan's tests | `pnpm --filter @command/core exec vitest run test/undo-placement.test.ts` | all pass |
| All tests | `pnpm test` | all pass |
| Build | `pnpm build` | exit 0 (not re-run during planning) |

## Scope

**In scope**
- `packages/core/src/rules.ts` (add `setRuleEnabled`, `deleteRule`)
- `packages/core/src/organize.ts` (add `unassignResources`)
- `packages/core/src/catalog-views.ts` (`getMoveTargets`, `MoveTargets` type)
- `packages/core/src/admin.ts` (`listRuleDetails`: add `canManage` per rule)
- `packages/core/test/undo-placement.test.ts` (create)
- `apps/web/src/app/actions.ts` (two rule actions), `apps/web/src/app/(app)/resources/actions.ts` (one action)
- `apps/web/src/components/admin/rule-controls.tsx` (create), `apps/web/src/app/(app)/rules/page.tsx`
- `apps/web/src/components/catalog/catalog-dialogs.tsx` (`MoveButton` only)

**Out of scope**
- `packages/mcp/` and `packages/core/src/changesets/`: none of this is available to AI clients. Do not add an
  `update_rule`, `delete_rule` or `unassign_resource` operation.
- `packages/db/src/schema/`: no schema change, no migration. Do not add a foreign key to `assigned_by_rule_id`.
- Editing a rule's conditions, priority or target. A rule is replaced by removing it and approving a new one.
- The bulk inbox board (`apps/web/src/components/organize/inbox-board.tsx`).

## Git workflow

Branch `improve/020-pause-rules-and-back-to-unassigned` from `improve/integration`. Commit after each green
step group with one plain sentence, for example `A rule can be paused, resumed or removed by the people who
could have created it`. Never push.

## Steps

### Step 1: `setRuleEnabled` and `deleteRule` in core

In `packages/core/src/rules.ts` add both functions. Shared guard, in this order:

1. `ctx.principal.via === "mcp"` → `throw new CommandError("forbidden", "AI clients can't change rules. A person does that in Command")`.
2. Load the rule by id. If absent, or `!ctx.can("resource:read", rule.organizationId)` → `throw notFound("Rule")`.
3. Parse `rule.match` with `ruleMatchSchema.safeParse`. The connection id is `match.data.connectionId` when it
   parses, otherwise `null`.
4. Require `ctx.can("resource:organize", rule.organizationId)` **and** `ctx.canManageConnection(connectionId)`.
   If either is false → `throw forbidden("Only people who can organize this organization and manage the rule's connection can change this rule")`.
   (The viewer can already see the rule, so `forbidden` reveals nothing.)

`setRuleEnabled(db: Database, ctx, ruleId: string, enabled: boolean)`: update `enabled`, audit
`rule.paused` or `rule.resumed` (`organizationId`, `targetType: "rule"`, `targetId`, `details: { name }`),
return `{ enabled }`. It does **not** run rules; resuming takes effect on the next run.

`deleteRule(db: Database, ctx, ruleId: string)`: in one transaction, count resources with
`assignedByRuleId = ruleId`, delete the row, audit `rule.deleted` with
`details: { name, match, organizationId, productId, placed: <count> }` so the rule can be reconstructed from
the audit trail. Resources it placed keep their organization, product and `assignedByRuleId`. Return
`{ placed }`.

`rules.ts` must import `CommandError`, `forbidden`, `notFound` from `./errors` and `AuthContext` from
`./authz`. Check `packages/core/src/authz.ts` does not import `rules.ts` (it does not at `4ed936b`).

**Verify**: `pnpm typecheck` → exit 0.

### Step 2: `unassignResources` in core

In `packages/core/src/organize.ts`, next to `assignResources`:

```ts
export const unassignResourcesInput = z.object({ resourceIds: z.array(z.string().startsWith("res_").max(40)).min(1).max(200) });
export async function unassignResources(db: Database, ctx: AuthContext, input: z.input<typeof unassignResourcesInput>)
```

Human-only (same message style as `assignResources`). In one transaction: select the rows with
`visibleResourceCondition(ctx)` `FOR UPDATE`; if fewer rows than ids → `notFound("Resource")`. For each row:
already unassigned → skip; `connectionId === null` → `throw new CommandError("invalid", "This resource was
added by hand, so it has no connection. Unassigned would hide it from everyone. Move it to another
organization instead")`; otherwise require `ctx.can("resource:organize", r.organizationId)` (`ctx.assert`) and
`ctx.canManageConnection(r.connectionId)` (else `forbidden("Only people who manage this resource's connection
can send it back to Unassigned")`). All-or-nothing: any failure rolls the whole call back. Then set
`organizationId: null, productId: null, assignedVia: null, assignedByRuleId: null, assignedAt: null, updatedAt`
and audit `resource.unassigned` with `organizationId: <previous>` and
`details: { from: { organizationId, productId, assignedVia, assignedByRuleId } }`. Return `{ unassigned: n }`.
Do not run rules here.

**Verify**: `pnpm typecheck` → exit 0.

### Step 3: Tell the dialog whether Unassigned is allowed, and which rule would take it back

Change `getMoveTargets` so its `res` parameter also carries `id`, `type` and `metadata`, and add to
`MoveTargets`:

```ts
/** Whether "Unassigned" is offered, and why not. `reclaimedBy` names an enabled rule that matches it now. */
unassign: { allowed: boolean; reason: string | null; reclaimedBy: { id: string; name: string } | null };
```

`allowed` is true only for an assigned resource with a connection the viewer manages and
`resource:organize` in its organization. Reasons, in plain words: already unassigned (`allowed: false,
reason: null`); no connection (the sentence from step 2); viewer does not manage the connection. For
`reclaimedBy`, load enabled rules whose organization the viewer can read (the resource page already does this:
see "Facts, and which visible rules match on each one" in the same file), order by `priority` then
`createdAt` as `runRules` does, and return the first for which `ruleMatches(parsedMatch, res)` is true. Update
the one caller (the resource overview in the same file) to pass the extra fields. `canMove`, `reason` and
`targets` keep their meaning, with one exception: when the viewer may unassign but is an editor in no
organization, `canMove` stays true so the dialog opens.

**Verify**: `pnpm typecheck` → exit 0.

### Step 4: `canManage` on each rule

In `listRuleDetails` (`packages/core/src/admin.ts`) add `canManage: boolean` to `RuleDetail`, computed with the
same two conditions as step 1's guard (and false over MCP). The page uses it only to hide buttons; core
re-checks on every call.

**Verify**: `pnpm typecheck` → exit 0.

### Step 5: Tests

Create `packages/core/test/undo-placement.test.ts`, modeled on `packages/core/test/overview.test.ts`, id prefix
`up` (`usr_upadmin`, `org_upa`, `con_upshared0000000`, …). Fixtures: an instance admin who owns org A; an
editor in org A who manages no connection; a member of org B only; one shared connection (no owner) and
resources on it; one hand-made resource with no connection; two rules in org A on the shared connection.
See the test plan below for the cases.

**Verify**: `pnpm --filter @command/core exec vitest run test/undo-placement.test.ts` → all pass.

### Step 6: Server actions

- `apps/web/src/app/actions.ts`: `setRuleEnabledAction(ruleId: string, enabled: boolean)` and
  `deleteRuleAction(ruleId: string)`, written like `setAiAccessAction`; both `revalidatePath("/rules")` and
  `revalidatePath("/", "layout")` (sidebar counts).
- `apps/web/src/app/(app)/resources/actions.ts`: `unassignResourceAction(resourceId: string)`, written like
  `moveResourceAction` in that file, revalidating the same paths plus `/inbox`.

**Verify**: `pnpm typecheck` → exit 0.

### Step 7: Controls on the Rules page

Create `apps/web/src/components/admin/rule-controls.tsx` (`"use client"`), exporting
`RuleControls({ ruleId, name, enabled, placed })`. Two controls, shown in the rule card's status row
(`ml-auto`), rendered only when `rule.canManage`:

- **Pause / Resume**: a `pill sm` button built like `RunRulesButton` (transition, toast, `router.refresh()`).
  Toasts: "Paused. It won't place anything until you resume it." / "Resumed. It runs on the next sync, or
  press Run rules now."
- **Remove…**: a `pill sm bad` button opening a confirm dialog built like `MoveButton`'s. Title
  `Remove this rule?`. Body: `It placed {placed} resource(s). They stay where they are. New resources that
  match will wait in Unassigned.` Confirm button "Remove rule" (`pill bad`), cancel "Keep it". The rule's name
  is text written by whoever proposed it: render it as text only.

Do not change the page's layout, stats or copy beyond adding the controls.

**Verify**: `pnpm typecheck && pnpm build` → exit 0.

### Step 8: "Unassigned" in the move dialog

In `MoveButton`, add an option `Unassigned (decide later)` at the end of the Organization select with value
`"__unassigned"`, only when `move.unassign.allowed`. When chosen: disable the Product select; show one line
under it in `var(--muted)` at 13px: when `reclaimedBy` is set, `The rule "{name}" matches this resource and
will place it again on its next run. Pause that rule first if you don't want that.`; otherwise `It leaves
{organization} and waits in Unassigned. Dashboards that show it will say it's unavailable.`; submit calls
`unassignResourceAction` and toasts `Back in Unassigned.` When `!move.unassign.allowed && move.unassign.reason`,
show that reason as a disabled option's `title`. The existing dialog description for the normal case is unchanged.

**Verify**: `pnpm typecheck && pnpm build` → exit 0.

## Test plan

In `packages/core/test/undo-placement.test.ts`:

- pausing a rule stops `runRules` from placing a matching unassigned resource; resuming lets it place it
- an editor who does not manage the rule's connection gets `forbidden` for pause and for delete
- a member of another organization gets `not_found` for both
- an MCP principal (`via: "mcp"`, scopes including `resource:organize`) gets `forbidden` for both
- deleting a rule removes the row, keeps the resources it placed in their organization, and writes a
  `rule.deleted` audit event whose details include the match
- `listRuleDetails` reports `canManage` true for the admin and false for the editor
- `unassignResources` clears organization, product, `assignedVia` and `assignedByRuleId`, and writes
  `resource.unassigned`
- a resource with no connection is refused with code `invalid` and stays where it was
- an editor who does not manage the connection is refused; a member of another organization gets `not_found`
- a batch with one refusable resource changes nothing (all-or-nothing)
- an MCP principal is refused
- after unassigning, `runRules` with an enabled matching rule places it again, and with that rule paused it stays
- `getMoveTargets` returns `unassign.allowed` true with `reclaimedBy` naming the matching rule, and
  `allowed: false` with a reason for the hand-made resource

Filter every assertion by this file's own ids.

## Done criteria

- [ ] `pnpm typecheck` exits 0
- [ ] `pnpm test` exits 0, including at least 13 new tests in `undo-placement.test.ts`
- [ ] `pnpm build` exits 0
- [ ] `grep -n "setRuleEnabled\|deleteRule" packages/core/src/rules.ts` shows both exports
- [ ] `grep -rn "setRuleEnabled\|deleteRule\|unassignResources" packages/mcp/src` returns nothing
- [ ] `git status --short packages/db` is empty
- [ ] `plans/README.md` row updated

## STOP conditions

- `rule.enabled` is no longer read by `runRules`, or plan 011 replaced `runRules` with a function this plan's
  description no longer fits.
- `assigned_by_rule_id` has gained a foreign key (then deleting a rule needs a decision about its on-delete
  behavior that this plan does not make).
- Making `unassign` work appears to need a change to `visibleResourceCondition` or to the schema.
- A step's verification fails twice after an honest fix.

## Merge note

Wave 4. **Merge 020 before 023**: both edit `rules.ts` and the Rules and Connections pages. Plans 011 and 012
are already merged when you start; keep their changes.

## Deploy notes

None. No migration, no setting.

## Maintenance notes

- If rules ever become editable, reuse step 1's guard; it is the single definition of "may change this rule".
- A reviewer should check that every new core function refuses `via === "mcp"` and that no test asserts an
  instance-wide count.
- Deferred on purpose: unassigning from the bulk inbox board, and an "undo" that restores the previous
  placement from the audit event.
