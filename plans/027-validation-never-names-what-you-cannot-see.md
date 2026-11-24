# Plan 027: A proposal's preview never names an organization or connection the proposer cannot see

> **Executor instructions**: Read `plans/EXECUTOR.md` first. Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the next step. If anything in the
> "STOP conditions" section occurs, stop and report; do not improvise. When done, update the status row for this
> plan in `plans/README.md`.
>
> **Drift check (run first)**: `git diff --stat 4ed936b..HEAD -- packages/core/src/changesets/validate.ts`
> Plans 005, 012, 013 and 017 edited this file before you. That is expected. Compare the "Current state" excerpts
> against the live code **by content**, not by line number. If the three lookups described below are gone or
> already filtered, treat it as a STOP condition.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW
- **Depends on**: plans/013-renames-names-and-input-limits.md (same file; 013 already narrows the product-name check)
- **Category**: security
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

Command's rule is that an id the caller cannot see behaves exactly like an id that does not exist, and never
reveals a name. Change-set validation breaks that rule in two places. It loads organizations and connections by
whatever ids the proposal contains, with no visibility filter, and then writes their real names into the
per-operation summary. The operation itself is correctly refused, but the refusal text still carries the name.
An AI client receives those summaries as the `preview` of `propose_changes`
(`packages/mcp/src/index.ts`, `preview: v.operations.map(...)`), so anyone who holds an old organization or
connection id (a former member, for example) can turn it into a name. The fix is to load only what the proposer
may see, so every name lookup falls back to neutral text.

## Current state

File: `packages/core/src/changesets/validate.ts`. Role: validates a proposal's operations in order and builds a
human-readable report per operation. It runs when a change set is proposed and again at approval, both times with
the **proposer's** authorization context `ctx` (an `AuthContext` from `packages/core/src/authz.ts`).

Products and dashboards are already loaded with a visibility filter (this is the pattern to copy), `validate.ts:89-94`:

```ts
  const products = await (ids.productIds.length
      ? db
          .select({ id: schema.product.id, organizationId: schema.product.organizationId, name: schema.product.name })
          .from(schema.product)
          .where(and(inArray(schema.product.id, ids.productIds), inArrayOrNone(schema.product.organizationId, ctx.orgIdsWith("org:read"))))
      : Promise.resolve([]));
```

Connections and organizations are not, `validate.ts:113-124`:

```ts
  const connections = await (ids.connectionIds.length
      ? db
          .select({ id: schema.connection.id, name: schema.connection.name, provider: schema.connection.provider })
          .from(schema.connection)
          .where(inArray(schema.connection.id, ids.connectionIds))
      : Promise.resolve([]));
  const orgs = await (ids.organizationIds.length
      ? db
          .select({ id: schema.organization.id, name: schema.organization.name })
          .from(schema.organization)
          .where(inArray(schema.organization.id, ids.organizationIds))
      : Promise.resolve([]));
```

The name helper already has the right fallback, `validate.ts:131`:

```ts
  const orgName = (id: string) => orgs.find((o) => o.id === id)?.name ?? "an organization you can't access";
```

Where the names reach the report:

- `create_product`: `report.summary = \`Create product "${op.name}" in ${orgName(op.organizationId)}\`` (the
  operation fails with "Organization not found" from `permissionError`, but the summary keeps the real name).
- `create_rule`, `validate.ts:312` and `:319`: the check is correct
  (`if (!conn || !ctx.canManageConnection(op.match.connectionId)) fail(i, \`Connection ${op.match.connectionId} not found\`)`),
  but the summary then prints `${conn?.name ?? op.match.connectionId}` and `orgName(op.organizationId)`.
- `checkLayoutRefs`: `belongs to ${orgName(r.organizationId)}` for a resource the proposer can see.

Helpers on `AuthContext` you will use (`packages/core/src/authz.ts`): `orgIdsWith(permission): string[]`
(organizations where the caller holds a permission, already narrowed by token scopes and the organization's AI
setting for AI clients) and `canManageConnection(connectionId): boolean`. `inArrayOrNone(column, values)` is a
local helper at the bottom of `validate.ts` that yields `false` for an empty list.

Convention: inaccessible things read as "not found" (see `CommandError` and `notFound` in
`packages/core/src/errors.ts`). Never add a message that says "you don't have access to X" with X's name.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Typecheck | `pnpm typecheck` | exit 0 |
| This plan's tests | `pnpm --filter @command/core exec vitest run test/validation-privacy.test.ts` | all pass |
| All tests | `pnpm test` | all pass, including the new file |

## Scope

**In scope** (the only files you should modify):
- `packages/core/src/changesets/validate.ts` (the two lookups and nothing else)
- `packages/core/test/validation-privacy.test.ts` (create)

**Out of scope** (do NOT touch):
- The product-name duplicate check and `loadProductSlugs`: plan 013 already restricted it to organizations where
  the caller may organize. If it is still unrestricted on your branch, STOP (013 is not merged).
- Any change to which operations pass or fail. This plan changes wording only: the same proposals must be valid
  or invalid as before.
- `packages/mcp/src/index.ts`. The preview is built from these summaries; fixing the summaries fixes it.

## Git workflow

- Branch: `improve/027-validation-never-names-what-you-cannot-see` from `improve/integration`.
- One commit; message is one plain sentence, for example:
  `A proposal's preview no longer names organizations or connections the proposer cannot see`
- Do NOT push or open a PR.

## Steps

### Step 1: Write the failing tests

Create `packages/core/test/validation-privacy.test.ts`, modeled on `packages/core/test/overview.test.ts`
(`createDb(TEST_DB_URL)` in `beforeAll`, fixed ids with the prefix `vp`, a `ui(userId)` principal helper,
`pool.end()` in `afterAll`). Fixture: two organizations, "Vp Visible" and "Vp Hidden"; one person who is an
`owner` of the first and not a member of the second; a connection named "Vp secret conn" owned by the hidden
organization; a connection owned by the visible organization. Call `validateOperations(db, ctx, operations)`
(exported from `validate.ts`; check its exact signature and return shape in the file) and assert on the returned
report's per-operation `summary` and error strings joined together:

1. `create_product` aimed at the hidden organization's id: the operation is not ok, and the text does not contain
   `"Vp Hidden"`.
2. `create_rule` in the visible organization that matches on the hidden connection's id: not ok, and the text
   does not contain `"Vp secret conn"`.
3. `create_rule` in the visible organization on the visible connection: ok, and the summary still contains that
   connection's name and `"Vp Visible"` (names you may see are still shown).
4. `create_product` in the visible organization: ok, summary contains `"Vp Visible"`.

**Verify**: `pnpm --filter @command/core exec vitest run test/validation-privacy.test.ts` → tests 1 and 2 fail
(names leak), 3 and 4 pass. If 1 and 2 already pass, STOP: the leak is gone or the fixture is wrong.

### Step 2: Load only what the proposer may see

In `validate.ts`:

- Organizations: add the visibility filter, same shape as the products query:
  `.where(and(inArray(schema.organization.id, ids.organizationIds), inArrayOrNone(schema.organization.id, ctx.orgIdsWith("org:read"))))`.
- Connections: keep the query, then keep only manageable rows before building `connectionById`:
  `const connectionById = new Map(connections.filter((c) => ctx.canManageConnection(c.id)).map((c) => [c.id, c]));`
  The existing `create_rule` check (`!conn || !ctx.canManageConnection(...)`) keeps working, and the summary's
  `conn?.name ?? op.match.connectionId` now falls back to the id.

Do not change `orgName`; its fallback text is already right.

**Verify**: `pnpm --filter @command/core exec vitest run test/validation-privacy.test.ts` → all 4 pass.
`pnpm typecheck` → exit 0.

### Step 3: Confirm nothing else changed

**Verify**: `pnpm test` → every test passes. The existing change-set tests in `core.test.ts` ("refuses
cross-organization references", "respects per-organization AI access") must pass unchanged.

## Test plan

The four cases in step 1, in `packages/core/test/validation-privacy.test.ts`. Do not assert instance-wide counts.

## Done criteria

- [ ] `pnpm typecheck` exits 0
- [ ] `pnpm test` exits 0 and includes `validation-privacy.test.ts` with 4 passing tests
- [ ] `grep -n 'from(schema.organization)' -A2 packages/core/src/changesets/validate.ts` shows `orgIdsWith("org:read")` in the `where`
- [ ] `git status` shows changes only in the two in-scope files (plus `plans/README.md`)
- [ ] `plans/README.md` status row updated

## STOP conditions

- The organizations or connections lookup in `validate.ts` is already filtered, or `orgName` no longer exists.
- An existing change-set test fails after step 2. That means a valid proposal relied on an unfiltered lookup;
  report which test and why instead of loosening the filter.
- `loadProductSlugs` still reads products of organizations the caller cannot organize in (plan 013 not merged).

## Merge note

Shares `packages/core/src/changesets/validate.ts` with plans 005, 012, 013 and 017. Run this plan after 013 is
merged. It edits only the two lookups near the top of `validateOperations`; keep every other change.

## Deploy notes

None.

## Maintenance notes

- Any new lookup added to `validateOperations` must be filtered by what the proposer can see before its name is
  used in a summary. A reviewer should check every `${...name}` interpolation in a summary or error string.
- Approval re-validates with the proposer's stored principal, so a reviewer with wider access sees the same
  neutral text the proposer saw. That is intended.
