# Plan 004: Server actions report real errors and let sign-in redirects through

> **Executor instructions**: Read `plans/EXECUTOR.md` first. Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the next step. If anything in the
> "STOP conditions" section occurs, stop and report; do not improvise. When done, update the status row for this
> plan in `plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 4ed936b..HEAD -- apps/web/src/app/actions.ts "apps/web/src/app/(app)/inbox/actions.ts" "apps/web/src/app/(app)/resources/actions.ts" apps/web/src/lib/session.ts`
> If any of these changed since this plan was written, compare the "Current state" excerpts against the live
> code before proceeding. Match excerpts by content, not line number. A real mismatch is a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW (only the error path of server actions changes)
- **Depends on**: plans/001 (it adds the unit-test setup in `apps/web` this plan's test runs in)
- **Category**: bug
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

Every button in the UI that changes something (approve, reject, assign, save layout, add product, logo, run
rules) calls a server action. Each action resolves the signed-in person inside a `try` block. When the session
has expired, or the person must set up two-factor first, that lookup signals it by calling Next's `redirect()`,
which works by **throwing**. The `catch` swallows the throw, so instead of going to the sign-in page the person
sees "Something went wrong. Check the server logs." and the server logs a bogus error. Sessions are deleted
whenever `command.yaml` changes a password or removes someone, so this is the normal experience after an access
change. Three copies of the wrapper exist and they already disagree: only one turns a validation error into a
readable message. After this plan there is one wrapper, redirects pass through, validation errors are readable,
and an unexpected failure carries a short reference the operator can find in the logs.

## Current state

Files:

- `apps/web/src/lib/session.ts` — `requireSignedIn` and `requireContext`. Not changed by this plan.
- `apps/web/src/app/actions.ts` — 13 actions, all through a private `attempt()`.
- `apps/web/src/app/(app)/inbox/actions.ts` — `assignResourcesAction`, own try/catch.
- `apps/web/src/app/(app)/resources/actions.ts` — `moveResourceAction`, own try/catch.

The throw that gets swallowed (`apps/web/src/lib/session.ts:14` and `:28`):

```ts
  if (!session) redirect("/login");
  ...
  if (user.twoFactorRequired && !user.twoFactorEnabled) redirect("/two-factor");
```

Wrapper one (`apps/web/src/app/actions.ts:27-39`):

```ts
export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false, error: string };

async function attempt<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    if (e instanceof CommandError) return { ok: false, error: e.message };
    const message = (e as { body?: { message?: string } })?.body?.message;
    if (message) return { ok: false, error: message };
    console.error(e);
    return { ok: false, error: "Something went wrong. Check the server logs." };
  }
}
```

Every action calls `requireContext()` inside the function it hands to `attempt`, for example `:41-48`:

```ts
export async function createProductAction(organizationId: string, name: string, description?: string) {
  return attempt(async () => {
    const { ctx, db } = await requireContext();
```

Wrapper two (`apps/web/src/app/(app)/inbox/actions.ts:10-27`) has its own type `OrganizeResult<T>` and is the
only one that handles a validation error:

```ts
  } catch (e) {
    if (e instanceof CommandError) return { ok: false, error: e.message };
    if ((e as { name?: string })?.name === "ZodError") return { ok: false, error: "Pick an organization and at least one resource." };
    console.error(e);
    return { ok: false, error: "Something went wrong. Check the server logs." };
  }
```

Wrapper three (`apps/web/src/app/(app)/resources/actions.ts:11-26`) has its own type `CatalogResult<T>` and
handles only `CommandError`.

Facts checked during planning:

- The three result types are structurally identical: `{ ok: true; data?: T } | { ok: false; error: string }`.
  `OrganizeResult` and `CatalogResult` are used only inside their own files, and `ActionResult` only inside
  `actions.ts` (`grep -rn "ActionResult\|OrganizeResult\|CatalogResult" apps/web/src`).
- Callers read only `res.ok`, `res.error` and `res.data?.…` (`review-actions.tsx`, `logo-editor.tsx`,
  `assign-dialog.tsx`, `catalog-dialogs.tsx`, `run-rules-button.tsx`, `canvas.tsx`, `org-forms.tsx`,
  `ai-access-select.tsx`). No caller changes in this plan.
- Next 16.4.5 exports the helper for exactly this case:
  `apps/web/node_modules/next/dist/client/components/navigation.d.ts:128` exports `unstable_rethrow`, documented
  in `unstable-rethrow.d.ts` as "rethrow internal Next.js errors so that they can be handled by the framework …
  you should use this function before you do any error handling".
- Core validates input with Zod and throws `ZodError` (for example `createResourceSchema.parse` in
  `packages/core/src/catalog.ts:147`). Today a bad URL in "Add resource" surfaces as "Something went wrong".
- Better Auth's `APIError` carries `body.message`; the existing `(e as { body?… }).body?.message` line is what
  reads it. Keep that behavior.
- `createDashboardAction` (`actions.ts:66-73`) calls `redirect()` **after** `attempt` returns, outside any
  `try`. That already works; leave it as it is.
- A file that starts with `"use server"` may export only async functions (type exports are erased and are fine).
  The shared wrapper is not an action, so it must live in a file **without** `"use server"`.

Conventions: comments say why in plain sentences; user-facing text is short and has no exclamation marks.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Typecheck | `pnpm typecheck` | exit 0 |
| Web unit tests (added by plan 001) | `pnpm --filter @command/web test` | all pass, including the new file |
| Core tests | `pnpm test` | unchanged counts |
| Production build | `pnpm build` | exit 0 (not re-run during planning) |

## Scope

**In scope** (the only files you may modify or create):

- `apps/web/src/lib/action.ts` (create)
- `apps/web/src/lib/action.test.ts` (create; if plan 001's `apps/web/vitest.config.ts` uses another `include`
  pattern, put the test where that pattern finds it and say so in your report)
- `apps/web/src/app/actions.ts`
- `apps/web/src/app/(app)/inbox/actions.ts`
- `apps/web/src/app/(app)/resources/actions.ts`

**Out of scope** (do NOT touch):

- The **body** of `runRulesAction` in `apps/web/src/app/actions.ts` (the permission check and the `runRules`
  call). Plan 011 owns it. You only change which `attempt` it uses, which needs no edit inside the function.
- `apps/web/src/lib/session.ts`: the redirects are correct; the wrapper was wrong.
- Any component that calls an action. Names, parameters and result shapes stay exactly as they are.
- `packages/mcp/src/index.ts`: it has a similar generic error for AI clients; not part of this plan.

## Git workflow

- Branch `improve/004-server-actions-errors-and-redirects` from `improve/integration`, in its own worktree
  (see EXECUTOR.md).
- One or two commits, each one plain sentence, for example
  `Server actions share one error wrapper that lets sign-in redirects through`.
- Never push.

## Steps

### Step 1: Confirm the test setup exists

Check that `apps/web/package.json` has a `test` script and `apps/web/vitest.config.ts` exists (plan 001), and
read the config: note the `include` pattern, the `@` alias, and how `server-only` is stubbed.

**Verify**: `pnpm --filter @command/web test` → exits 0 (plan 001's smoke test passes).

### Step 2: Write the wrapper's test first

Create `apps/web/src/lib/action.test.ts`. Import `attempt` from `./action` (it does not exist yet) and cover:

1. a function that returns a value → `{ ok: true, data: <value> }`;
2. a function that throws `new CommandError("forbidden", "No access")` (import `CommandError` from
   `@command/core`) → `{ ok: false, error: "No access" }`;
3. a function that throws an error whose `name` is `"ZodError"` and whose `issues` is
   `[{ path: ["url"], message: "Must be an http(s) URL" }]` → `{ ok: false, error: "url: Must be an http(s) URL" }`;
4. the same with `path: []` → `error` is just the message;
5. the same error with the option `{ invalid: "Pick an organization and at least one resource." }` → that text;
6. an object thrown with `{ body: { message: "Managed in command.yaml" } }` → that message;
7. `new Error("boom")` → `ok` is false, `error` matches `/^Something went wrong \(ref [0-9a-f]{8}\)\.$/`, and
   `console.error` (spy on it) was called once with a first argument containing the same reference;
8. **a redirect is rethrown**: a function that calls `redirect("/login")` from `next/navigation` makes
   `attempt` reject, and the rejection has a `digest` string starting with `NEXT_REDIRECT`. If `redirect()`
   cannot be called outside a request in the test environment, throw
   `Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/login;307;" })` instead and
   assert the same error object comes back out.

**Verify**: `pnpm --filter @command/web test` → fails because `./action` does not exist.

### Step 3: Create `apps/web/src/lib/action.ts`

No `"use server"` directive. Start with `import "server-only";`. Target shape:

```ts
import "server-only";
import { randomUUID } from "node:crypto";
import { unstable_rethrow } from "next/navigation";
import { CommandError } from "@command/core";

export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

/**
 * Runs a server action's body and turns failures into a result the UI can show.
 * Next signals "go to sign-in" by throwing; those throws must reach the framework.
 */
export async function attempt<T>(fn: () => Promise<T>, opts: { invalid?: string } = {}): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    unstable_rethrow(e);                       // redirects, notFound and other framework signals
    if (e instanceof CommandError) return { ok: false, error: e.message };
    if (isZodError(e)) return { ok: false, error: opts.invalid ?? describeIssue(e.issues[0]) };
    const message = (e as { body?: { message?: string } })?.body?.message;   // Better Auth APIError
    if (message) return { ok: false, error: message };
    const ref = randomUUID().slice(0, 8);
    console.error(`[action ${ref}]`, e);
    return { ok: false, error: `Something went wrong (ref ${ref}).` };
  }
}
```

- Detect a Zod error by shape (`name === "ZodError"` and an `issues` array), as `inbox/actions.ts` does today.
  Do not import `zod` in `apps/web` for this: another plan removes `zod` from this package's dependencies.
- `describeIssue({ path, message })` returns `message` when `path` is empty, otherwise
  `` `${path.join(".")}: ${message}` ``. With no issue at all return `"That input isn't valid."`.

**Verify**: `pnpm --filter @command/web test` → all pass. `pnpm typecheck` → exit 0.

### Step 4: Port `apps/web/src/app/actions.ts`

Delete the local `ActionResult` type and the local `attempt` function (lines 27-39 at planning time). Import
both from `@/lib/action` (`import { attempt, type ActionResult } from "@/lib/action";`). Leave every action's
name, parameters and body as they are. `CommandError` is still imported because several bodies throw it.

**Verify**: `pnpm typecheck` → exit 0. `grep -n "Check the server logs" apps/web/src/app/actions.ts` → no match.

### Step 5: Port the two other files

`(app)/inbox/actions.ts`: remove `OrganizeResult` and the try/catch; the body becomes

```ts
export async function assignResourcesAction(input: {...}): Promise<ActionResult<{ assigned: number }>> {
  return attempt(async () => {
    const { ctx, db } = await requireContext();
    const data = await assignResources(db, ctx, { /* the same normalization as today */ });
    revalidatePath("/", "layout");
    return data;
  }, { invalid: "Pick an organization and at least one resource." });
}
```

`(app)/resources/actions.ts`: remove `CatalogResult` and the try/catch; wrap the same body in `attempt` and
return `{ changed: assigned > 0 }` from it. Keep the three `revalidatePath` calls. Drop imports that are no
longer used (`CommandError` in both files).

**Verify**: `pnpm typecheck` → exit 0.
`grep -rn "OrganizeResult\|CatalogResult\|Check the server logs" apps/web/src` → no match.

### Step 6: Full check

**Verify**: `pnpm typecheck && pnpm test && pnpm --filter @command/web test` → all exit 0.
`pnpm build` → exit 0 (this is the check that the `"use server"` files still export only async functions).

## Test plan

- New: `apps/web/src/lib/action.test.ts`, the eight cases in Step 2. Case 8 is the regression test for the bug.
- No core test changes. `pnpm test` must report the same counts as before this plan.
- Structural pattern: plan 001's smoke test in `apps/web` for imports and config.

## Done criteria

- [ ] `pnpm typecheck` exits 0
- [ ] `pnpm --filter @command/web test` exits 0 and runs the eight new cases
- [ ] `pnpm test` exits 0 with unchanged counts
- [ ] `pnpm build` exits 0
- [ ] `grep -rn "Check the server logs" apps/web/src` returns nothing
- [ ] `grep -rn "async function attempt" apps/web/src` returns exactly one line, in `apps/web/src/lib/action.ts`
- [ ] `git status` shows only the five in-scope files (plus `plans/README.md`)
- [ ] `plans/README.md` status row updated

## STOP conditions

- `apps/web` has no `test` script or no vitest config (plan 001 is not merged). Do not create a test setup here.
- `unstable_rethrow` is not exported from `next/navigation` in the installed Next version. Report the installed
  version; do not hand-roll a digest check without saying so.
- `pnpm build` fails with a message about non-async exports in a `"use server"` file, and removing the type
  import does not fix it.
- Any caller would need a change to compile. The result shape must not change.
- `runRulesAction` no longer looks like the excerpt in plan 011's "Current state" because plan 011 already ran:
  that is fine, leave its body alone; only stop if the function no longer goes through `attempt`.

## Merge note

Plan 011 (wave 3) edits the body of `runRulesAction` in `apps/web/src/app/actions.ts`. This plan must be merged
first. Plan 013 gives several core schemas plain-language messages; they flow through `describeIssue` unchanged.

## Deploy notes

None. After deploying, a quick manual check: sign in, delete your session cookie in another tab, then press any
action button. You should land on the sign-in page, not see an error toast.

## Maintenance notes

- Every new server action should call `attempt` from `@/lib/action` and resolve the principal inside it.
- The `ref` in the generic message is the only link between what a person saw and the server log line. If
  structured logging is added later, log the same reference as a field.
- A reviewer should check that no action lost a `revalidatePath` call during the port, and that
  `searchIconsAction`'s explicit `Promise<ActionResult<IconHit[]>>` return type still compiles.
