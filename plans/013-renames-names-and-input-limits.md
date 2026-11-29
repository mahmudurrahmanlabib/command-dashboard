# Plan 013: Renaming a person, odd product names and oversized input no longer fail or slip through

> **Executor instructions**: Read `plans/EXECUTOR.md` first. Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the next step. If anything in the
> "STOP conditions" section occurs, stop and report; do not improvise. When done, update the status row for this
> plan in `plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 4ed936b..HEAD -- packages/core/src/config.ts packages/core/src/catalog.ts packages/core/src/util.ts packages/core/src/dashboards.ts packages/core/src/changesets/validate.ts packages/core/src/changesets/apply.ts`
> Several of these are expected to have changed: plan 003 edited the people section of `config.ts` (what
> happens when someone is disabled or removed), plan 005 edited `validate.ts`, `apply.ts` (`update_dashboard`,
> `rejectChangeSet`, `proposeChangeSet`), plan 006 edited `buildTemplateLayout` in `dashboards.ts`, and plan 012
> edited `listChangeSets` in `apply.ts`. This plan touches **different functions**. Read each file as it is now
> and match the excerpts below by content. Stop only if a function this plan edits no longer resembles its
> excerpt.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: MED (part A changes how `command.yaml` entries are matched to existing accounts)
- **Depends on**: plans/003, plans/005, plans/012
- **Category**: bug
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

Three everyday inputs go wrong today:

- **A. Renaming a person.** Whoever runs Command edits `command.yaml` and restarts. If they change someone's
  `username` and keep the `email`, or re-add a removed person under a new username, the apply tries to insert a
  second account with the same email, the database refuses, and the whole file is rolled back: no user, role,
  organization or connection change in that edit takes effect. The sign-in page only says the file "wasn't
  applied".
- **B. Product names.** A product name is turned into a slug that must be unique per organization. Any name
  with no Latin letters or digits ("Продукт", "日本") becomes the slug `item`, and names that differ only in
  punctuation share a slug, so the second such product fails with "Something went wrong". A name of only
  spaces is accepted and stored empty. There is no length limit on the UI path.
- **C. Unbounded text.** The AI's operations cap titles and descriptions; the same fields typed in the UI go
  to the database unchecked, up to the 2 MB request limit.

## Current state

**A. `packages/core/src/config.ts`, `syncCommandConfig`, the users loop** (about lines 203-250 at planning time):

```ts
    for (const u of config.users) {
      const email = (u.email ?? `${u.username}@${PLACEHOLDER_EMAIL_DOMAIN}`).toLowerCase();
      // Match by username; adopt a pre-existing account by email the first time.
      const found =
        existingUsers.find((x) => x.username === u.username) ??
        (u.email ? existingUsers.find((x) => !x.username && x.email.toLowerCase() === email) : undefined);
      ...
      if (!found) {
        userId = newId("user");
        await tx.insert(schema.user).values({ id: userId, name: u.name, email, ... username: u.username, ... });
```

`existingUsers` is read once before the loop. Adoption by email only happens when the stored row has **no**
username. `user.email` is unique (`packages/db/src/schema/auth.ts:16`, `email: text("email").notNull().unique()`).
People removed from the file are banned with the reason `"Removed from command.yaml"` and **keep** their email
and username. When a row is found, the existing code already lifts a ban the file put in place and sets
`username`, `email`, `name`, `role` from the file:

```ts
        const configBan = found.banReason === REMOVED || found.banReason === DISABLED;
        const patch = { name: u.name, email, username: u.username, displayUsername: u.username, role, ... };
```

The file's own validation already refuses two entries with the same email
(`commandConfigSchema`, `config.ts:83`: `Email "…" is used twice`). Nothing to add there.

**B. `packages/core/src/util.ts`** (whole file):

```ts
export function slugify(value: string): string {
  return (value.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
      .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "item");
}
```

`packages/core/src/catalog.ts`, `createProduct` (about lines 181-195): no validation.

```ts
export async function createProduct(db: Tx, ctx: AuthContext, input: { organizationId: string; name: string; description?: string }) {
  ctx.assert("resource:organize", input.organizationId);
  const id = newId("product");
  await db.insert(schema.product).values({ id, organizationId: input.organizationId, name: input.name.trim(), slug: slugify(input.name), description: input.description });
```

The unique index is `product_org_slug_uq` on `(organization_id, slug)` (`packages/db/src/schema/command.ts`).
The AI path has limits (`packages/core/src/changesets/operations.ts:34-44`): `name` trimmed, 1 to 80
characters; `description` trimmed, up to 500. It checks for duplicates by **slug** and calls that a duplicate
**name** (`packages/core/src/changesets/validate.ts`, the `create_product` case):

```ts
        const slug = slugify(op.name);
        const key = `${op.organizationId}:${slug}`;
        if (existingSlugs.has(key)) fail(i, `A product named "${op.name}" already exists in ${orgName(op.organizationId)} (${existingSlugs.get(key)}). Use its id instead`);
```

`existingSlugs` comes from `loadProductSlugs` at the bottom of that file, which selects `id`, `organizationId`
and `slug` for every organization named in a `create_product` operation, without checking that the caller may
see that organization. Apply inserts with `slug: slugify(op.name)` (`changesets/apply.ts`, `create_product`).

**C.** `createDashboard` in `packages/core/src/dashboards.ts` stores `input.title.trim()` and
`input.description` unchecked; `saveDashboardLayout` stores `input.title?.trim() || current.title`;
`rejectChangeSet` in `changesets/apply.ts` stores `reason` unchecked. The AI's limits for dashboards are a
title of 1 to 80 characters and a description up to 300 (`operations.ts:70-93`). The rejection note field in
the UI has `maxLength={500}` (`apps/web/src/components/review-actions.tsx`).

Conventions: validate inside the core function with Zod, as `createResource` does
(`catalog.ts:131-147`: an exported schema, then `schema.parse(input)` as the first line). Give each limit a
plain message, because the UI shows a validation error's first message as it is (plan 004). Throw
`CommandError("conflict", …)` for "already exists".

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Typecheck | `pnpm typecheck` | exit 0 |
| The new test files | `pnpm --filter @command/core exec vitest run test/config-rename.test.ts test/input-limits.test.ts` | all pass |
| All core tests | `pnpm test` | all pass |

## Scope

**In scope**:

- `packages/core/src/config.ts` (the users loop in `syncCommandConfig`: how an entry finds its stored row)
- `packages/core/src/catalog.ts` (`createProduct`, plus one new helper)
- `packages/core/src/dashboards.ts` (`createDashboard`, and the title in `saveDashboardLayout`)
- `packages/core/src/changesets/validate.ts` (the `create_product` case and `loadProductSlugs`)
- `packages/core/src/changesets/apply.ts` (the `create_product` case in `executeOperations`; the `reason`
  parameter of `rejectChangeSet`)
- `packages/core/test/config-rename.test.ts`, `packages/core/test/input-limits.test.ts` (create)

**Out of scope** (do NOT touch):

- `slugify` itself. Its output for existing names must not change (stored slugs depend on it).
- What happens to disabled and removed people (plan 003's part of `config.ts`), passwords, organizations,
  memberships and connections in `syncCommandConfig`.
- `changesets/operations.ts`. The AI's limits stay where they are; this plan copies the numbers.
- The database schema. No migration.
- UI components. The forms already show whatever message an action returns.
- People declared **without** an email: they are matched by username only, as today (see Maintenance notes).

## Git workflow

- Branch `improve/013-renames-names-and-input-limits` from `improve/integration`, own worktree.
- One commit per part (A, B, C), one plain sentence each, for example
  `Renaming a username in command.yaml keeps the person's account`.
- Never push.

## Steps

### Step 1 (A): Test, then fix, renaming a person

Create `packages/core/test/config-rename.test.ts`, modeled on `packages/core/test/config-health.test.ts`
(its `hasher` stub at lines 26-29, the YAML-in-a-template-string style, `parseCommandConfig(text, env)` then
`syncCommandConfig(db, config, hasher)`, and `process.env.COMMAND_ENCRYPTION_KEY ??= …` in `beforeAll`). Use
usernames starting with `rn-`. **Note:** `syncCommandConfig` is instance-wide by design: it blocks every user
not in the file and removes the memberships of every organization not in it. The existing config test does the
same; test files run one after another and each seeds its own rows, so this is safe, but assert only on your
own rows.

Tests:

1. **"a renamed username keeps the same account"**: apply a file with `rn-owner` (instance admin) and
   `rn-ada` with `email: rn-ada@test.test`, a member of one organization. Record ada's user id. Apply again with
   the entry renamed to `rn-ada-l`, same email, same membership under the new name. Expect: the sync does not
   throw; exactly one `user` row has that email; its id is unchanged; its `username` is `rn-ada-l`; it is not
   banned; it is still a member of the organization.
2. **"a removed person can come back under a new username"**: apply without the ada entry (the row is banned
   with reason "Removed from command.yaml"), then apply with `rn-ada-2` and the same email. Expect the same
   user id, `banned = false`, username `rn-ada-2`.
3. **"an email handed to a different person in the same edit does not cross accounts"**: file 1 has `rn-bo`
   with email `rn-x@test.test`. File 2 changes bo's email to `rn-y@test.test` and adds `rn-cy` with email
   `rn-x@test.test`, with **cy listed before bo** in the file (listed the other way round it already works
   today). Expect: no throw; bo keeps their id and now has `rn-y@…`; cy is a **new** id with `rn-x@…`.

**Verify**: run the file → tests 1, 2 and 3 fail: the second apply throws a database unique-constraint error
on the user email.

Fix, in the users loop:

- Process entries that match a stored row **by username** first, then the rest. The simplest correct form:
  build `const ordered = [...config.users].sort(...)` so matched-by-username entries come first (a stable sort
  on a boolean), and loop over `ordered`. This frees an email that an existing person is giving up before
  anyone else claims it (test 3).
- Replace the email fallback: when no stored row has this username and the entry has an `email`, adopt the
  stored row with that email **only if** (a) that row's username is not declared anywhere in the file, and
  (b) no earlier entry in this run already claimed that row (`userIds` holds the claimed ids). Keep the
  existing "row has no username" case working (it satisfies (a)).
- Do nothing else: an adopted row flows through the existing `found` branch, which already updates the
  username, lifts a ban the file itself put in place, and runs the password logic.
- Update the comment above `found` to say what the two rules are and why.

**Verify**: all three tests pass. `pnpm --filter @command/core exec vitest run test/config-health.test.ts` →
all pass.

### Step 2 (B): Test, then fix, product names

Create `packages/core/test/input-limits.test.ts`, modeled on `packages/core/test/overview.test.ts`, id prefix
`il`: one owner of one organization, an AI principal helper copied from `core.test.ts` (`ai()` and `ctxFor()`).

Tests:

1. **"two products whose names have no Latin letters both get created"**: `createProduct` with `"Продукт"` then
   `"日本"` → two rows, different slugs.
2. **"names that differ only in punctuation get distinct slugs"**: `"Atlas"` then `"Atlas!"` → slugs `atlas`
   and `atlas-2`.
3. **"the same name twice is refused, whatever the letter case"**: `"Atlas"` then `" atlas "` → rejects with
   `{ code: "conflict" }`.
4. **"a blank or oversized name is refused"**: `"   "` and an 81-character name each reject (a Zod error whose
   first issue message is the plain sentence from the schema); a 501-character description rejects.
5. **"an AI proposal follows the same rules"**: a change set with `create_product` named `"Atlas"` (already
   exists) is `invalid` with a message containing `already exists`; one named `"Atlas?"` is `pending`, and after
   approval the product exists with a slug different from `atlas`.

**Verify**: run the file → tests 1 to 5 fail.

Fix:

- In `catalog.ts`, add and export
  `createProductSchema = z.object({ organizationId: z.string().min(1).max(64), name: z.string().trim().min(1, "Give the product a name.").max(80, "Product names can be up to 80 characters."), description: z.string().trim().max(500, "Descriptions can be up to 500 characters.").optional() })`
  and parse it as the first line of `createProduct` (before `ctx.assert`, as `createResource` does).
- In `catalog.ts`, add
  `export async function productSlugFor(db: Tx, organizationId: string, name: string): Promise<string>`: load
  the slugs of that organization's products; return `slugify(name)` if free, else the first free of
  `<base>-2`, `<base>-3`, … (`slugify` caps the base at 60 characters; the suffix may take it a little past
  that, which is fine: the column has no length limit).
- In `createProduct`, after the permission check: if a product in that organization has the same name
  (compare trimmed, lower-cased) throw
  `new CommandError("conflict", \`A product named "${name}" already exists in this organization.\`)`; then
  insert with `slug: await productSlugFor(...)`.
- In `validate.ts`: make `loadProductSlugs` also select `name` and key its map by
  `` `${organizationId}:${name.trim().toLowerCase()}` `` (rename it `loadProductNames`). The `create_product`
  case compares by that name key instead of the slug key, **and only when `err` is null** (the caller may
  organize in that organization), so the message never confirms a product in an organization the caller cannot
  act in. Keep adding the new product to the map so two creates of one name in a single change set still fail.
- In `apply.ts`, `create_product`: `slug: await productSlugFor(tx, op.organizationId, op.name)`.
- Remove imports of `slugify` that are no longer used.

**Verify**: tests 1 to 5 pass. `pnpm test` → no regression (the existing tests create products named
"Gamma", "X", "Nope").

### Step 3 (C): Test, then fix, the remaining unbounded fields

Add to `input-limits.test.ts`:

6. **"a dashboard title is 1 to 80 characters"**: `createDashboard` with a blank title and with 81 characters
   reject; `saveDashboardLayout` with an 81-character `title` rejects and leaves the revision unchanged; with
   an empty `title` it keeps the current title (today's behavior).
7. **"a rejection note is at most 500 characters"**: `rejectChangeSet` with a 501-character reason rejects and
   the change set stays `pending`.

Fix: in `dashboards.ts`, a small schema for `createDashboard` input
(`title: z.string().trim().min(1, "Give the dashboard a title.").max(80, "Dashboard titles can be up to 80 characters.")`,
`description: z.string().trim().max(300, …).optional()`, `organizationId`, `template` passed through) parsed
first; in `saveDashboardLayout`, parse `input.title` with `z.string().trim().max(80, …).optional()` before the
transaction; in `rejectChangeSet`, parse `reason` with `z.string().trim().max(500, "Notes can be up to 500 characters.").optional()`
as the first statement after `assertHumanReviewer`.

**Verify**: tests 6 and 7 pass.

### Step 4: Full check

**Verify**: `pnpm typecheck && pnpm test` → exit 0, with 10 new tests passing in the two new files.

## Test plan

Two new files: `config-rename.test.ts` (3 tests) and `input-limits.test.ts` (7 tests), as listed in the steps.
Write each group before its fix and see it fail first.

## Done criteria

- [ ] `pnpm typecheck` exits 0
- [ ] `pnpm test` exits 0 with the 10 new tests passing
- [ ] `grep -n "slug: slugify" packages/core/src/catalog.ts packages/core/src/changesets/apply.ts` returns nothing
- [ ] `grep -n "createProductSchema.parse\|productSlugFor" packages/core/src/catalog.ts` shows both
- [ ] `git status` shows only the seven in-scope files (plus `plans/README.md`)
- [ ] `plans/README.md` status row updated

## STOP conditions

- The users loop in `syncCommandConfig` was restructured by plan 003 so that there is no single place where an
  entry finds its stored row. Report what you see instead of re-deriving the design.
- A fix for part A would lift a ban that was **not** put in place by the file (`banReason` other than the two
  constants). The existing code deliberately keeps such bans; do not change that.
- Test 3 of part A cannot pass without changing the unique constraint or the order of other sync phases.
- An existing test relies on two products in one organization having the same name.
- `validate.ts`'s `create_product` case was rewritten by plan 012 to no longer use a slug map.

## Merge note

This plan is merged **after 012** in wave 2 (both touch `changesets/validate.ts` and `apply.ts`; 012 changes
`listChangeSets` and visibility, this plan changes `create_product` and the rejection note). It also edits
`config.ts` after plan 003 and `dashboards.ts` after plan 006, in different functions. Keep both sides in any
conflict.

## Deploy notes

None. Worth telling the operator: a person can now be renamed in `command.yaml` by changing `username` and
keeping `email`; their history, sessions policy and two-factor setup stay with the account.

## Maintenance notes

- People declared without an `email` get a placeholder address built from the username, so renaming them still
  creates a new account and blocks the old one. If that becomes a problem, add an explicit stable `id` field to
  the file's user entries; do not guess from the display name.
- `productSlugFor` reads then inserts; two simultaneous creates of similar names can still collide on the
  unique index. That surfaces as a generic error. If it is ever seen in practice, map PostgreSQL error `23505`
  on `product_org_slug_uq` to a `conflict`.
- Reviewers: confirm the name check in `validate.ts` runs only when the caller may organize in that
  organization, and that `slugify` is byte-for-byte unchanged.
