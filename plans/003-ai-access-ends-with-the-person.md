# Plan 003: A person disabled or removed in `command.yaml` loses their AI client's access at once

> **Executor instructions**: Read `plans/EXECUTOR.md` first, then follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the next step. If anything in the
> "STOP conditions" section occurs, stop and report; do not improvise. When done, update the status row for this
> plan in `plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 4ed936b..HEAD -- packages/core/src/config.ts packages/core/src/authz.ts packages/core/src/index.ts apps/web/src/lib/session.ts apps/web/src/app/api packages/db/src/schema/auth.ts`
> If any of these changed since this plan was written, compare the "Current state" excerpts against the live code
> (match by content, not line number). A real mismatch is a STOP condition.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: MED (it changes how every request's identity is built)
- **Depends on**: none
- **Category**: security
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

Access to Command is decided in `command.yaml`: delete or disable a person there, restart, and they are out. That
holds for the browser, because the sync deletes their sessions. It does not hold for the AI client they connected.
The MCP endpoint identifies the caller from the access token alone and never asks whether that person is still
allowed in; the sync never touches the OAuth grants; and refresh tokens renew themselves for 30 days at a time.
So a disabled person's AI keeps reading every organization they belonged to and keeps proposing changes, a
removed former admin's AI is still treated as an instance admin, and changing a leaked password does not cut off a
grant made with it. After this plan, one core function decides who a request acts as and refuses blocked people,
and the sync ends a person's AI access in the same transaction that blocks them.

## Current state

**The MCP route trusts the token subject and reads only the role.** `apps/web/src/app/api/mcp/route.ts:18-29`:

```ts
const mcp = createMcpHandler(
  async ({ authInfo }) => {
    const userId = String(authInfo?.extra?.userId ?? "");
    const [user] = await getDb().select({ role: schema.user.role }).from(schema.user).where(eq(schema.user.id, userId));
    const principal: Principal = {
      userId,
      via: "mcp",
      clientId: authInfo?.clientId,
      scopes: new Set(authInfo?.scopes ?? []),
      isInstanceAdmin: user?.role === "admin",
    };
    return createCommandMcpServer({ db: getDb(), principal, publicUrl: env.publicUrl });
  },
```

Further down, `requireMcpAuth(auth, async (request, claims) => { … })` receives the verified token claims and
returns `new Response("Token has no subject", { status: 401 })` when `claims.sub` is missing. That callback is the
place to refuse a blocked person.

**The sync blocks people but leaves their AI grants.** `packages/core/src/config.ts`, inside `syncCommandConfig`:

```ts
// :261-264  a changed password
if (nextHash) {
  if (current) {
    await tx.update(schema.account).set({ password: nextHash, updatedAt: now }).where(eq(schema.account.id, current.id));
    await tx.delete(schema.session).where(eq(schema.session.userId, userId));
// :277  a person with `disabled: true` (their memberships stay, because the file still lists them)
if (banned) await tx.delete(schema.session).where(eq(schema.session.userId, userId));
// :280-291  everyone not in the file
const keep = [...userIds.values()];
const removed = await tx
  .update(schema.user)
  .set({ banned: true, banReason: REMOVED, updatedAt: now })
  .where(and(notInArray(schema.user.id, keep), eq(schema.user.banned, false)))
  .returning({ id: schema.user.id });
const goneIds = (await tx.select({ id: schema.user.id }).from(schema.user).where(notInArray(schema.user.id, keep))).map((r) => r.id);
if (goneIds.length) {
  await tx.delete(schema.session).where(inArray(schema.session.userId, goneIds));
  await tx.delete(schema.member).where(inArray(schema.member.userId, goneIds));
}
```

Nothing here touches the OAuth tables, and removal leaves `role` as it was (`"admin"` stays `"admin"`).

**The OAuth tables** (`packages/db/src/schema/auth.ts`, generated; never edit): `oauthAccessToken`
(`userId` nullable, `clientId`), `oauthRefreshToken` (`userId` not null, `clientId`), `oauthConsent` (`userId`
nullable, `clientId`). `user` has `role: text`, `banned: boolean` (default false), `banReason`, `banExpires`.

**Why deleting rows is not enough on its own.** In the installed OAuth provider
(`node_modules/.pnpm/@better-auth+oauth-provider@1.7.17_*/node_modules/@better-auth/oauth-provider/dist/authorize-*.mjs`):
the refresh grant only checks that the user exists (`findUserById` then `if (!user) throw … "user not found"`,
about line 2354), never `banned`; refresh tokens with the `offline_access` scope deliberately survive session
deletion (about line 2824); access tokens are signed JWTs valid for an hour (`accessTokenExpiresIn ?? 3600`) and
are checked by signature, not by a database row. `apps/web/src/lib/auth-plugins.ts:63` allows `offline_access`.
So both halves are needed: delete the grants (no renewal) **and** refuse blocked people when the principal is
built (the hour-long token already issued stops working at once).

**The principal is built in four places, each differently:**

| File | What it does today |
|---|---|
| `apps/web/src/lib/session.ts:12-22` (`requireSignedIn`) | From the session; role from the **session**; `redirect("/login")` if none. `requireContext` (`:25-30`) adds the two-factor gate: `redirect("/two-factor")` when `twoFactorRequired && !twoFactorEnabled` |
| `apps/web/src/app/api/search/route.ts:9-16` | From the session; own copy of the two-factor gate (403); role from the session |
| `apps/web/src/app/api/media/[id]/route.ts:15-22` | From the session; role from the session; **no two-factor gate** |
| `apps/web/src/app/api/mcp/route.ts:20-28` | From the token; role from the database; no `banned` check |

`Principal` and `AuthContext.load(db, principal)` are in `packages/core/src/authz.ts:79-87` and `:102`.
`packages/core/src/index.ts` re-exports every core module with `export * from "./…"`.

**Convention to copy:** core functions take `db` (type `Tx` or `Database` from `@command/db`) first and use the
Drizzle builder; see `clientNames` in `packages/core/src/overview.ts:52-60` for a small read helper.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Typecheck | `pnpm typecheck` | exit 0 |
| New tests | `pnpm --filter @command/core exec vitest run test/ai-access.test.ts` | all pass |
| All core tests | `pnpm test` | `69 passed` plus your new tests |

## Scope

**In scope** (the only files you should modify):
- `packages/core/src/principal.ts` (create)
- `packages/core/src/index.ts` (one export line)
- `packages/core/src/config.ts` (people section of `syncCommandConfig` only)
- `apps/web/src/lib/session.ts`
- `apps/web/src/app/api/mcp/route.ts`
- `apps/web/src/app/api/search/route.ts`
- `apps/web/src/app/api/media/[id]/route.ts`
- `packages/core/test/ai-access.test.ts` (create)
- `docs/security/threat-model.md` (one bullet, step 6)

**Out of scope** (do NOT touch):
- `packages/db/src/schema/auth.ts` and migrations: no schema change is needed.
- `apps/web/src/lib/auth.ts`, `auth-plugins.ts`: do not remove `offline_access` (AI clients rely on refresh) and
  do not add Better Auth hooks here (plans 010 and 014 own `auth.ts`).
- The user-matching logic at the top of the people loop in `config.ts` (plan 013 owns it).
- Memberships of disabled people: keep them. The file still lists the person; the blocked check is what stops them.
- A UI to disconnect one AI client (plan 021 builds it on the helper you add here).

## Git workflow

- Branch: `improve/003-ai-access-ends-with-the-person`, from `improve/integration`.
- Commit per step group; one plain sentence each, for example:
  `Blocked people get no principal, and the config sync ends their AI clients' access`
- Do not push or open a pull request.

## Steps

### Step 1: One core function builds the principal

Create `packages/core/src/principal.ts` and export it from `index.ts` (`export * from "./principal";`):

```ts
/** Who a request acts as. Returns null when the person does not exist or is blocked (disabled or removed in command.yaml). */
export async function loadPrincipal(
  db: Tx,
  input: { userId: string; via: Principal["via"]; clientId?: string; scopes?: Iterable<string> },
): Promise<Principal | null>
```

It selects `id`, `role`, `banned` for `input.userId` from `schema.user`. No row, an empty `userId`, or
`banned === true` → `null`. Otherwise it returns `{ userId, via, clientId?, scopes?, isInstanceAdmin }` where
`isInstanceAdmin` is `role === "admin"` **from the database row**, and `scopes` is a `Set` only when
`input.scopes` was given (leave it `undefined` for first-party sessions: `authz.ts` treats `undefined` as "the
person's full role"). Do not set `clientId` or `scopes` keys to `undefined` explicitly if the object is compared
in tests; spread them conditionally as `proposeChangeSet` does in `changesets/apply.ts`.

In the same file add:

```ts
/** Ends a person's AI access: their OAuth access tokens, refresh tokens and (unless kept) consents. One client, or all of them. */
export async function revokeAiAccess(
  db: Tx,
  input: { userId: string; clientId?: string; keepConsents?: boolean },
): Promise<{ accessTokens: number; refreshTokens: number; consents: number }>
```

Delete from `schema.oauthAccessToken` **first** (it references refresh tokens), then `schema.oauthRefreshToken`,
then `schema.oauthConsent` unless `keepConsents`. Filter by `userId`, and also by `clientId` when given. Use
`.returning({ id })` to count. It writes no audit event itself; callers do.

**Verify**: `pnpm typecheck` → exit 0.

### Step 2: The four entry points use it

`apps/web/src/lib/session.ts`: keep `getSession`. Add a non-redirecting variant and build the redirecting ones
on it:

```ts
type SessionState = { status: "signed_out" } | { status: "two_factor_required"; … } | { status: "ok"; ctx; session; db };
export const loadSessionContext = cache(async (): Promise<SessionState> => { … });
```

It gets the session; no session → `signed_out`; `loadPrincipal(db, { userId: session.user.id, via: "ui" })`
returning `null` → `signed_out` (a blocked person with a stale cookie is signed out); then the two-factor rule
(`twoFactorRequired && !twoFactorEnabled`) → `two_factor_required` carrying `ctx`, `session`, `db`; else `ok`.
`requireSignedIn` redirects to `/login` on `signed_out` and returns `{ ctx, session, db }` otherwise (the
two-factor setup page needs it without the gate). `requireContext` additionally redirects to `/two-factor`.
Their return shapes must not change: many pages destructure `{ ctx, db, session }`.

`apps/web/src/app/api/search/route.ts`: replace its own session, two-factor and principal code with
`loadSessionContext()`; keep its responses (401 `unauthorized`, 403 `two_factor_required`).

`apps/web/src/app/api/media/[id]/route.ts`: use `loadSessionContext()`; anything other than `ok` → the existing
`notFound()` response. This adds the two-factor gate the route lacked.

`apps/web/src/app/api/mcp/route.ts`: in the `requireMcpAuth` callback, after the `claims.sub` check, call
`loadPrincipal(getDb(), { userId: String(claims.sub), via: "mcp", clientId, scopes })`. On `null` return
`new Response("This account can no longer use Command", { status: 401 })`. Pass the principal to the handler
through `authInfo.extra` (for example `extra: { principal }`) and have the `createMcpHandler` factory read it
instead of querying the user table. Remove the now-unused `eq`/`schema` imports.

**Verify**: `pnpm typecheck` → exit 0, and
`grep -rn "isInstanceAdmin:" apps/web/src` → no matches (the web app no longer builds a principal by hand).

### Step 3: The sync ends AI access when it blocks someone

In `packages/core/src/config.ts`, people section, inside the existing transaction (`tx`):

1. Changed password (the `if (current)` branch that deletes sessions): also
   `await revokeAiAccess(tx, { userId, keepConsents: true })`. Tokens go, so every AI client must sign in again
   with the new password; the consent record stays so the person is not asked to re-approve scopes.
2. Disabled person (`if (banned) …`): also `await revokeAiAccess(tx, { userId })`.
3. Removed people (`goneIds`): for each id `await revokeAiAccess(tx, { userId: id })`, and set their role back:
   add `role: "user"` to an update over `goneIds` (do it for every gone id, not only the newly banned ones, so
   installs that were synced before this fix are repaired on the next start).

Import from `./principal`. Add a `warnings` entry only if nothing else reports it; do not change
`ConfigSyncResult`'s shape.

**Verify**: `pnpm typecheck` → exit 0; `pnpm --filter @command/core exec vitest run test/config-health.test.ts`
→ still all pass.

### Step 4: Tests

Create `packages/core/test/ai-access.test.ts` (see Test plan).

**Verify**: `pnpm --filter @command/core exec vitest run test/ai-access.test.ts` → all pass.

### Step 5: Prove the tests test something

Temporarily revert step 3 only (`git stash push packages/core/src/config.ts`), run the new test file, confirm
the sync tests **fail**, then `git stash pop`.

**Verify**: failing before, passing after. Quote both summaries in your report.

### Step 6: Update the threat model

In `docs/security/threat-model.md`, section "command.yaml (ADR-0007)", replace the bullet that begins
`**Removal is immediate on apply:**` with one that says: removed or disabled people are blocked, their sessions
are deleted, and their AI clients' tokens and consents are deleted in the same transaction; a blocked person gets
no principal on any path (browser, search, media, MCP), so an access token issued earlier stops working at once;
a changed password deletes that person's sessions and AI tokens.

**Verify**: `pnpm test` → all pass; `git status --short` shows only in-scope files.

## Test plan

`packages/core/test/ai-access.test.ts`, modeled on `packages/core/test/config-health.test.ts` (it shows how to
call `parseCommandConfig(yaml, env)` and `syncCommandConfig(db, config, hasher)` with a fake hasher, and that a
config needs at least one `instance_admin`). Use usernames and ids with the prefix `aia`. Insert OAuth fixture
rows directly: one `schema.oauthClient` (`clientId: "aia-client"`, `redirectUris: ["http://localhost/cb"]`), and
per person one refresh token, one access token and one consent (fake token strings such as `"aia-rt-1"`).

- `loadPrincipal` returns a principal for an active person, with `isInstanceAdmin` taken from the database role.
- `loadPrincipal` returns `null` for an unknown id, for an empty id, and for a person with `banned: true`.
- `loadPrincipal` passes `clientId` and `scopes` through for `via: "mcp"` and leaves `scopes` undefined for `"ui"`.
- `revokeAiAccess` with a `clientId` removes only that client's rows; with `keepConsents` it leaves the consent.
- Sync: a person set to `disabled: true` loses all three kinds of rows and gets no principal; their membership row
  still exists.
- Sync: a person removed from the file loses all three kinds of rows, has `role = "user"` afterwards even though
  they were an instance admin, and gets no principal.
- Sync: a changed password removes that person's tokens and keeps their consent.
- Sync: in each case another person's OAuth rows are untouched.

Assert on rows filtered by your own user ids, never on table-wide counts.

## Done criteria

- [ ] `pnpm typecheck` exits 0
- [ ] `pnpm test` exits 0 with `packages/core/test/ai-access.test.ts` present and at least 8 new tests passing
- [ ] `grep -rn "isInstanceAdmin:" apps/web/src` returns nothing
- [ ] `grep -n "loadPrincipal" apps/web/src/lib/session.ts apps/web/src/app/api/mcp/route.ts` matches both files
- [ ] `grep -c "revokeAiAccess" packages/core/src/config.ts` prints at least `3`
- [ ] Step 5's before/after result is in the report
- [ ] `git status` shows only in-scope files; `plans/README.md` status row updated

## STOP conditions

- The OAuth tables or their `userId` / `clientId` columns are not as described (the generated schema changed).
- `requireMcpAuth`'s callback cannot return a 401 response or cannot pass data to the handler through
  `authInfo.extra`: report what the installed `@better-auth/mcp` and `@modelcontextprotocol/server` allow.
- Any existing core test fails after step 3 and the cause is not obvious within two attempts.
- You find another place that builds a `Principal` for a real request (grep `via: "ui"` and `via: "mcp"` in
  `apps/web/src` and `packages/mcp/src`): add it to your report before changing it; it is not in scope by default.

## Merge note

`packages/core/src/config.ts` is edited again by plan 013 (the user-matching lines at the top of the people
loop). This plan touches only the password, disabled and removed branches. Plans 015 and 021 build on
`loadPrincipal` and `revokeAiAccess`; do not rename them.

## Deploy notes

- After this ships, the first start applies it retroactively: AI clients of anyone already disabled or removed
  are cut off, and removed former admins lose the admin role.
- People whose password changes must reconnect their AI clients (sign in again; no re-consent).
- Before merging, the operator should run the MCP end-to-end script against a demo instance
  (`pnpm --filter @command/mcp e2e`, see `docs/deploy.md`): this plan changes the MCP route.

## Maintenance notes

- Every new entry point (a REST API, a webhook acting for a person) must get its principal from `loadPrincipal`.
  Plan 019's lint rule can enforce "no object literal with `isInstanceAdmin` outside core".
- `loadPrincipal` adds one small query per request on the browser path. Plan 016 may wrap it in the request cache;
  it must stay a database read, never the session's cached role.
- Not done here, on purpose: a time-limited ban (`banExpires`) is treated as blocked until the sync lifts it.
