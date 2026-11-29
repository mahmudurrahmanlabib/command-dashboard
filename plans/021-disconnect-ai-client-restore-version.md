# Plan 021: An AI client can be disconnected, and an earlier dashboard version restored

> **Executor instructions**: Read `plans/EXECUTOR.md` first. Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the next step. If anything in
> "STOP conditions" occurs, stop and report; do not improvise. When done, update this plan's row in
> `plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 4ed936b..HEAD -- packages/core/src/dashboards.ts packages/core/src/layout.ts packages/core/src/principal.ts "apps/web/src/app/(app)/settings" "apps/web/src/app/(app)/d" apps/web/src/components/dashboard/canvas.tsx apps/web/src/app/actions.ts`
> Plans 003, 004, 016 and 017 edit these files before you. That is expected: match the excerpts below **by
> content**. Read `packages/core/src/principal.ts` and `parseStoredLayout` as they are on your branch.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: MED (touches what an AI client may do after its owner says stop; writes dashboard layouts)
- **Depends on**: plans/003-*.md, plans/017-*.md
- **Category**: direction
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

A person can see which AI clients they have connected but cannot disconnect one: the only way to cut off a
client today is to edit the database. And every dashboard save writes a version row "for undo and history"
(ADR-0002, ADR-0005), yet no screen lists versions and nothing can restore one, so an edit that went wrong, by
a person or by an approved AI proposal, cannot be taken back.

## Current state

**Connected AI clients.** `apps/web/src/app/(app)/settings/ai-clients.ts` runs a raw query in the web layer:

```ts
export async function connectedClients(db: Tx, userId: string) {
  const rows = await db
    .select({ clientId: schema.oauthConsent.clientId, scopes: schema.oauthConsent.scopes, createdAt: …, updatedAt: …, name: schema.oauthClient.name, uri: schema.oauthClient.uri })
    .from(schema.oauthConsent)
    .leftJoin(schema.oauthClient, eq(schema.oauthClient.clientId, schema.oauthConsent.clientId))
    .where(eq(schema.oauthConsent.userId, userId));
```

`apps/web/src/app/(app)/settings/ai/page.tsx` calls it (`const clients = await connectedClients(db, ctx.principal.userId)`)
and lists the result. There is no disconnect control. The repository rule is that domain reads live in
`packages/core`.

The OAuth tables are generated in `packages/db/src/schema/auth.ts` (never edit that file):
`oauthConsent(clientId, userId, scopes, …)`, `oauthRefreshToken(clientId, userId, revoked, …)`,
`oauthAccessToken(clientId, userId, refreshId, …)`.

**What plan 003 added (read it on your branch).** A module `packages/core/src/principal.ts` with
`revokeAiAccess(tx, { userId, clientId? })`, which deletes that person's OAuth access tokens, refresh tokens
and consents, for one client when `clientId` is given. Plan 003 also made the MCP route build its principal
through one core function that refuses a banned person.

**An access token is a signed JWT.** `apps/web/src/app/api/mcp/route.ts` verifies the token's signature,
issuer, audience and expiry; at `4ed936b` it does not look the token up in the database. Deleting token rows
therefore stops a client from *renewing* its access but does not invalidate a token it already holds. Step 2
closes that gap.

**Dashboard versions.** `packages/db/src/schema/command.ts` (table `dashboard_version`): `dashboardId`,
`revision`, `layout` (JSON), `title`, `createdByUserId`, `createdVia` (`ui` | `api` | `mcp` | `system`),
`changeSetId`, `createdAt`; unique on `(dashboardId, revision)`. Rows are written by `createDashboard` and
`saveDashboardLayout` (`packages/core/src/dashboards.ts`) and by an approved `update_dashboard`
(`packages/core/src/changesets/apply.ts`).

`listDashboardVersions` exists and has no caller:

```ts
export async function listDashboardVersions(db: Tx, ctx: AuthContext, dashboardId: string) {
  const [row] = await db.select({ organizationId: schema.dashboard.organizationId }).from(schema.dashboard).where(eq(schema.dashboard.id, dashboardId));
  if (!row || !ctx.can("dashboard:read", row.organizationId)) throw notFound("Dashboard");
  return db.select({ revision: …, createdVia: …, changeSetId: …, createdAt: … })
    .from(schema.dashboardVersion).where(eq(schema.dashboardVersion.dashboardId, dashboardId))
    .orderBy(desc(schema.dashboardVersion.revision)).limit(50);
}
```

The save path to reuse is `saveDashboardLayout` in the same file: it normalizes the layout, locks the
dashboard row `FOR UPDATE`, answers `not_found` without `dashboard:read`, asserts `dashboard:write`, compares
`baseRevision` with the current revision (a mismatch is a `conflict`), calls
`assertLayoutRefsInOrg(tx, ctx, layout, organizationId)`, bumps the revision, inserts a version row and audits
`dashboard.updated`. `assertLayoutRefsInOrg` **throws** when a widget refers to a resource or product that is
missing or outside the dashboard's organization. An old version can legitimately point at a resource that has
since moved, so a restore must drop such widgets instead of failing.

Helpers in `packages/core/src/layout.ts`: `parseStoredLayout(value)` (reads a stored layout; plan 017 changed
what it returns, so read its current signature), `toLayoutInput(layout)`, `normalizeLayout(input)`,
`layoutReferences(layout)` → `{ resourceIds, productIds }`.

Who saved a revision is already resolved by joining `user`: see `getDashboardEditor` in
`packages/core/src/home.ts`.

**Conventions to copy.** Human-only core write with audit: `setAiAccess` in `packages/core/src/orgs.ts:53-70`.
Server action: `saveLayoutAction` in `apps/web/src/app/actions.ts` (wrapper `attempt`, moved by plan 004 to
`apps/web/src/lib/action.ts`). A row with a per-row button that calls something, toasts and refreshes:
`apps/web/src/components/sessions-list.tsx` (the "Sign out" button, `className="pill sm"`). A dialog:
`MoveButton` in `apps/web/src/components/catalog/catalog-dialogs.tsx` (`Dialog`, `DialogHead`, `Actions`,
`DIALOG_STYLE`). Destructive button: `className="pill sm bad"`. Dashboard header buttons:
`apps/web/src/components/dashboard/canvas.tsx`, the `props.canEdit && (editing ? … : <button … className="pill solid" …>Edit layout</button>)` block.

## Commands you will need

| Purpose | Command | Expected |
|---|---|---|
| Typecheck | `pnpm typecheck` | exit 0 |
| This plan's tests | `pnpm --filter @command/core exec vitest run test/ai-clients-versions.test.ts` | all pass |
| All tests | `pnpm test` | all pass |
| Build | `pnpm build` | exit 0 (not re-run during planning) |

## Scope

**In scope**
- `packages/core/src/principal.ts` (add `listAiClients`, `disconnectAiClient`; extend the MCP principal check in step 2)
- `packages/core/src/dashboards.ts` (`listDashboardVersions`, new `restoreDashboardVersion`, a shared helper)
- `packages/core/test/ai-clients-versions.test.ts` (create)
- `apps/web/src/app/(app)/settings/ai-clients.ts` (delete), `apps/web/src/app/(app)/settings/ai/page.tsx`
- `apps/web/src/components/admin/disconnect-client-button.tsx` (create)
- `apps/web/src/components/dashboard/version-history.tsx` (create), `apps/web/src/components/dashboard/canvas.tsx` (one button)
- `apps/web/src/app/(app)/d/[dashboardId]/page.tsx` (pass versions), `apps/web/src/app/actions.ts` (two actions)

**Out of scope**
- `packages/db/src/schema/auth.ts` and any migration.
- `packages/mcp/`: no tool lists versions or restores one, and none disconnects a client.
- `apps/web/src/lib/auth.ts`, `auth-plugins.ts`: do not enable or call Better Auth's own consent endpoints.
- Deleting the `oauthClient` registration row: other people may use the same client.
- A visual diff between versions.

## Git workflow

Branch `improve/021-disconnect-ai-client-restore-version` from `improve/integration`. One plain-sentence
commit per green step group, for example `A person can disconnect an AI client from Settings`. Never push.

## Steps

### Step 1: List and disconnect in core

In `packages/core/src/principal.ts`:

- `listAiClients(db: Tx, ctx: AuthContext)`: the query from `ai-clients.ts`, for `ctx.principal.userId` only,
  returning `{ clientId, name, uri, scopes, createdAt, updatedAt }` sorted newest `updatedAt` first, scopes
  filtered to those containing `":"` as today. Keep whatever display-name helper the settings page uses after
  plan 008 (read it; do not re-introduce name-based brand matching if 008 removed it).
- `disconnectAiClient(db: Database, ctx: AuthContext, clientId: string)`: refuse `via === "mcp"`
  (`forbidden("AI clients can't disconnect themselves or each other")`); if the person has no consent row for
  that client → `notFound("AI client")`; in one transaction call `revokeAiAccess(tx, { userId, clientId })` and
  audit `ai_client.disconnected` (`actorUserId`, `via`, `targetType: "oauth_client"`, `targetId: clientId`,
  `details: { name }`). A person can only ever disconnect their own grant: the function takes no user id.

**Verify**: `pnpm typecheck` → exit 0.

### Step 2: Make a disconnect take effect at once

Open the core function the MCP route calls to build a principal (plan 003; it takes the token's user id and
client id and returns nothing for a banned person). Add one condition: for a request arriving over MCP, a
consent row for `(userId, clientId)` must exist; otherwise treat it exactly like the banned case (the route
answers 401).

Before coding, confirm this cannot lock out a legitimate client: search
`node_modules/.pnpm/@better-auth+oauth-provider@*/node_modules/@better-auth/oauth-provider/dist/` for
`skipConsent` and for where the consent row is written, and confirm that with Command's configuration
(`apps/web/src/lib/auth-plugins.ts`: `mcp({ consentPage: "/consent", … })`, no client marked `skipConsent`)
every authorization writes a consent row before a token is issued. Write what you found in the commit message.

**Verify**: `pnpm typecheck` → exit 0, and the step 5 test "a disconnected client's principal is refused" passes.

### Step 3: Version list with names, and a helper that drops what no longer exists

In `packages/core/src/dashboards.ts`:

- Extend `listDashboardVersions` to also return `createdByName` (left join `user`, as `getDashboardEditor`
  does) and `title`, and to mark the current one (`isCurrent: revision === dashboard.revision`).
- Add `pruneLayoutToOrg(tx, ctx, layout, organizationId)` returning `{ layout, dropped }`: compute
  `layoutReferences(layout)`; load the referenced resources with `getResourcesByIds(tx, ctx, ids)` and the
  products of that organization; remove every widget whose `resourceId`, or any id in its
  `WIDGETS.get(type).referencedIds(config)`, is not present **in this organization**; `dropped` is
  `{ widgetId, type, title, reason: "resource" | "product" }[]`. Sections are kept even if emptied. Do not
  change `assertLayoutRefsInOrg`; `saveDashboardLayout` keeps using it.

**Verify**: `pnpm typecheck` → exit 0.

### Step 4: `restoreDashboardVersion`

```ts
export async function restoreDashboardVersion(db: Database, ctx: AuthContext, input: { dashboardId: string; revision: number; baseRevision: number })
```

Human-only (`via === "mcp"` → `forbidden("AI clients propose dashboard changes as a change set")`). In one
transaction: lock the dashboard `FOR UPDATE`; `not_found` without `dashboard:read`; `ctx.assert("dashboard:write", …)`;
`current.revision !== baseRevision` → the same `conflict` error `saveDashboardLayout` throws; load the version
row for `(dashboardId, revision)` → `notFound("Dashboard version")` if absent; `revision === current.revision`
→ `CommandError("invalid", "That is already the current version")`. Read the stored layout with
`parseStoredLayout` (as plan 017 left it: if it reports a degraded layout, restore the valid part and add the
invalid widgets to `dropped` with reason `"invalid"`), prune it with step 3's helper, re-run
`normalizeLayout(toLayoutInput(pruned))` and refuse with `invalid` if that fails. Save as a **new** revision
(`current.revision + 1`) with the version's `title`, insert a `dashboard_version` row
(`createdByUserId`, `createdVia: ctx.principal.via`), and audit `dashboard.restored` with
`details: { revision: <new>, restoredFrom: <revision>, dropped: dropped.length }`. Return
`{ revision, restoredFrom, dropped }`. History is never rewritten: restoring adds a version.

**Verify**: `pnpm typecheck` → exit 0.

### Step 5: Tests

Create `packages/core/test/ai-clients-versions.test.ts`, modeled on `packages/core/test/overview.test.ts`, id
prefix `av`. For OAuth rows insert directly into `schema.oauthClient`, `schema.oauthConsent`,
`schema.oauthRefreshToken`, `schema.oauthAccessToken` with obviously fake token strings (`"av-fake-token-1"`).
Cases are in the test plan.

**Verify**: `pnpm --filter @command/core exec vitest run test/ai-clients-versions.test.ts` → all pass.

### Step 6: Settings page

Delete `apps/web/src/app/(app)/settings/ai-clients.ts`; the page calls `listAiClients(db, ctx)`. Add
`disconnectAiClientAction(clientId: string)` to `apps/web/src/app/actions.ts` (`revalidatePath("/settings/ai")`).
Create `apps/web/src/components/admin/disconnect-client-button.tsx` (`"use client"`): a `pill sm bad`
"Disconnect" button on each client row that opens a confirm dialog built like `MoveButton`'s: title
`Disconnect {name}?` (the name is untrusted text: render as text), body `It stops working with Command right
away. Proposals it already made stay in Review. To use it again, connect it and approve access again.`,
confirm "Disconnect", cancel "Keep it connected". Toast on success: `Disconnected.`

**Verify**: `pnpm typecheck && pnpm build` → exit 0, and
`grep -rn "ai-clients" apps/web/src` returns nothing.

### Step 7: History on the dashboard page

- `apps/web/src/app/(app)/d/[dashboardId]/page.tsx`: when `d.canEdit`, load
  `listDashboardVersions(db, ctx, dashboardId)` inside the page's existing `Promise.all` and pass it to the
  canvas as `versions`.
- `apps/web/src/app/actions.ts`: `restoreDashboardVersionAction(dashboardId, revision, baseRevision)`,
  written like `saveLayoutAction`, `revalidatePath(`/d/${dashboardId}`)`.
- `apps/web/src/components/dashboard/version-history.tsx` (`"use client"`): a `pill` button "History" with
  lucide's `HistoryIcon`, opening a dialog (same structure as `MoveButton`) that lists versions newest first.
  Each row: `Version {revision}`, `{createdByName ?? "someone"}{createdVia === "mcp" ? " via AI" : ""}`,
  `ago(createdAt)` from `@/components/cmd/primitives`, a chip "Current" (`<Chip tone="ok" size="xs">`) on the
  current one, and a `pill sm` "Restore" button on the others. Row markup follows the `<li>` rows in
  `sessions-list.tsx`. On success: toast `Restored version {n}.`, or when `dropped.length`:
  `Restored version {n}. {k} widget(s) were left out because what they showed is no longer in this organization.`;
  then close and `router.refresh()`. On a conflict show the server's message with a "Reload" action, as the
  canvas's own save does.
- `canvas.tsx`: render `<VersionHistory … />` next to "Edit layout" only when `props.canEdit && !editing`.

**Verify**: `pnpm typecheck && pnpm build` → exit 0.

## Test plan

In `packages/core/test/ai-clients-versions.test.ts`:

- `listAiClients` returns only the caller's own consents, newest first
- `disconnectAiClient` deletes that client's consent, refresh tokens and access tokens for the caller, and
  leaves the caller's other client and another person's grant for the same client untouched
- disconnecting a client the caller never connected is `not_found`; an MCP principal is `forbidden`
- an `ai_client.disconnected` audit event is written
- a disconnected client's principal is refused by the MCP principal function, and a still-connected one passes
- `listDashboardVersions` returns names and marks the current revision; a member of another organization gets `not_found`
- restoring revision 1 of a dashboard at revision 3 creates revision 4 whose layout equals revision 1's, and
  revisions 1–3 still exist
- a stale `baseRevision` is a `conflict` and changes nothing
- a viewer (no `dashboard:write`) is refused; an MCP principal is refused; a member of another organization gets `not_found`
- a version that references a resource since moved to another organization restores without that widget and
  reports it in `dropped`
- restoring the current revision is `invalid`

## Done criteria

- [ ] `pnpm typecheck` exits 0
- [ ] `pnpm test` exits 0, including at least 11 new tests in `ai-clients-versions.test.ts`
- [ ] `pnpm build` exits 0
- [ ] `test ! -e "apps/web/src/app/(app)/settings/ai-clients.ts"`
- [ ] `grep -rn "oauthConsent" apps/web/src/app/\(app\)/settings` returns nothing
- [ ] `grep -rn "restoreDashboardVersion\|disconnectAiClient" packages/mcp/src` returns nothing
- [ ] `git status --short packages/db` is empty
- [ ] `plans/README.md` row updated

## STOP conditions

- `packages/core/src/principal.ts` or `revokeAiAccess` does not exist on your branch (plan 003 is not merged).
- There is no single core function through which the MCP route builds its principal (step 2 has nowhere to go).
- Step 2's check of the library shows a token can be issued without a consent row. Then do not add the consent
  condition: ship steps 1 and 6 with the dialog text changed to "It can no longer renew its access. A session
  it has open stops within the hour.", and report it.
- `parseStoredLayout` no longer exists or cannot tell you which widgets it rejected.
- Restoring appears to need a change to `assertLayoutRefsInOrg` or to `saveDashboardLayout`'s behavior.

## Merge note

Wave 4. **Merge 017 before 021** (both edit `dashboards.ts` and `canvas.tsx`). 021 does not touch the
functions plan 016 rewrote (`getDashboard`).

## Deploy notes

After merging, the operator should run the MCP end-to-end script once (`pnpm --filter @command/mcp e2e`, see
`docs/deploy.md`) and connect one real AI client, then disconnect it in Settings and confirm its next call is
refused. Step 2 changes what every MCP request must satisfy.

## Maintenance notes

- If a "trusted client that skips consent" is ever introduced, step 2's condition must exempt it explicitly.
- `pruneLayoutToOrg` is the lenient twin of `assertLayoutRefsInOrg`. New widget types that reference ids must
  declare them in `referencedIds` or both will miss them.
- Deferred: showing what changed between two versions, and restoring from the Review screen after an applied
  proposal.
