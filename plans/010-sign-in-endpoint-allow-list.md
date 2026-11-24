# Plan 010: Only the sign-in endpoints Command uses are reachable

> **Executor instructions**: Read `plans/EXECUTOR.md` first, then follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the next step. If anything in the
> "STOP conditions" section occurs, stop and report; do not improvise. When done, update the status row for this
> plan in `plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 4ed936b..HEAD -- apps/web/src/lib/auth.ts apps/web/src/lib/auth-plugins.ts apps/web/src/lib/auth-client.ts apps/web/package.json`
> If `auth.ts` or the plugin list changed, or the Better Auth version in `apps/web/package.json` is no longer
> `1.7.17`, rebuild the endpoint table in "Current state" from the installed packages before proceeding (step 1
> shows how). A plugin added or removed since planning is a STOP condition.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: HIGH for sign-in and for AI clients connecting (a wrong list locks people out)
- **Depends on**: plans/001 (the `apps/web` unit-test setup)
- **Category**: security
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

Command uses the Better Auth library for sign-in, two-factor, sessions and the OAuth server that AI clients
connect through. The library's plugins register more than a hundred HTTP endpoints under `/api/auth`. Command
needs about twenty. Today `apps/web/src/lib/auth.ts` blocks a hand-written list of endpoints that would change accounts or
memberships behind `command.yaml`'s back, and leaves every other endpoint open. That includes read endpoints that
bypass the rule that all authorization lives in `packages/core`: for example the organization plugin will list an
organization's members **with their email addresses** to any member, while core's own member list deliberately
returns no email. It also means every library upgrade can open new endpoints nobody reviewed. After this plan
the rule is reversed: an endpoint is reachable only if it is on a short, tested allow-list.

## Current state

**The block list** `apps/web/src/lib/auth.ts:16-22` and the hook `:46-58`:

```ts
const MANAGED_IN_CONFIG = [
  /^\/sign-up\//,
  /^\/sign-in\/email$/,
  /^\/(change-email|change-password|set-password|reset-password|request-password-reset|forget-password|update-user|delete-user)/,
  /^\/organization\/(create|update|delete|invite-member|…|create-role|update-role|delete-role)/,
  /^\/admin\/(create-user|update-user|set-role|set-user-password|remove-user|ban-user|unban-user|impersonate-user|stop-impersonating)/,
];
…
hooks: {
  before: createAuthMiddleware(async (ctx) => {
    if (MANAGED_IN_CONFIG.some((re) => re.test(ctx.path))) {
      throw new APIError("FORBIDDEN", { message: "Accounts, passwords and memberships are managed in command.yaml. Ask whoever runs Command." });
    }
    if (ctx.path === "/two-factor/disable") {
      const session = await getSessionFromCtx(ctx);
      if ((session?.user as { twoFactorRequired?: boolean } | undefined)?.twoFactorRequired) {
        throw new APIError("FORBIDDEN", { message: "Two-factor authentication is required for your account in command.yaml." });
      }
    }
  }),
},
```

`ctx.path` is the endpoint's path relative to `/api/auth` (for example `/sign-in/username`).

**What the open endpoints expose.** Core's member list (`packages/core/src/home.ts:380-388`) selects
`id, userId, role, name, username`. The organization plugin's member list
(`node_modules/.pnpm/better-auth@1.7.17_*/node_modules/better-auth/dist/plugins/organization/adapter.mjs`, about
line 228) returns `user: { id, name, email, image }` for every member.

**Enabled plugins** (`apps/web/src/lib/auth-plugins.ts:44-71`): `username`, `twoFactor`, `admin`,
`organization`, `jwt`, `mcp` (built on the OAuth provider), `cimd`. Client plugins
(`apps/web/src/lib/auth-client.ts`): username, two-factor, organization, admin, OAuth provider.

**Every endpoint the installed 1.7.17 packages register** (collected during planning by searching the `dist`
folders for `createAuthEndpoint("…"` and `createOAuthEndpoint("…"`), and the decision for each:

| Path (relative to `/api/auth`) | Used by | Decision |
|---|---|---|
| `/ok`, `/error` | health and error page | allow |
| `/get-session` | `lib/session.ts`, `api/media/[id]/route.ts` (`auth.api.getSession`), the client library | allow |
| `/sign-in/username` | `(auth)/login/login-form.tsx`, the end-to-end script | allow |
| `/sign-out` | `components/shell/top-bar-actions.tsx` | allow |
| `/list-sessions` | `settings/page.tsx`, `settings/account/page.tsx` (`auth.api.listSessions`), `components/sessions-list.tsx` | allow |
| `/revoke-session`, `/revoke-other-sessions` | `components/sessions-list.tsx` | allow |
| `/two-factor/enable`, `/two-factor/verify-totp` | `components/two-factor-setup.tsx`, login form | allow |
| `/two-factor/verify-backup-code` | login form | allow |
| `/two-factor/disable` | `components/two-factor-setup.tsx` | allow, with the existing required-2FA guard |
| `/oauth2/authorize` | login form resumes here; every AI client | allow |
| `/oauth2/consent` | `(auth)/consent/consent-form.tsx`, the end-to-end script | allow |
| `/oauth2/continue` | the OAuth provider after sign-in | allow |
| `/oauth2/token`, `/oauth2/register`, `/oauth2/revoke`, `/oauth2/userinfo` | AI clients (token exchange and refresh, self-registration, disconnect, profile) | allow |
| `/jwks` | token verification by `/api/mcp` and by clients | allow |
| `/.well-known/oauth-authorization-server`, `/.well-known/openid-configuration` | discovery, forwarded by `app/.well-known/[...path]/route.ts` | allow |
| `/sign-up/*`, `/sign-in/email`, password and email changes, `/update-user`, `/delete-user`, organization and admin **write** endpoints | nobody | block with the existing "managed in command.yaml" message |
| `/organization/*` reads (`list`, `list-members`, `get-full-organization`, `get-active-member`, `set-active`, `has-permission`, …) | nobody (grep found no `authClient.organization` or `useActiveOrganization` use) | **block** |
| `/admin/*` reads (`list-users`, `get-user`, `list-user-sessions`, `has-permission`, …), `/admin/oauth2/*` | nobody | **block** |
| `/is-username-available` | nobody; it tells anyone which usernames exist | **block** |
| `/account-info`, `/list-accounts`, `/link-social`, `/unlink-account`, `/sign-in/social`, `/callback/:id`, `/verify-email`, `/send-verification-email`, `/update-session`, `/revoke-sessions`, `/refresh-token`, `/get-access-token`, `/verify-password`, `/delete-user/callback`, `/reset-password/:token` | nobody | **block** |
| `/two-factor/send-otp`, `/two-factor/verify-otp`, `/two-factor/get-totp-uri`, `/two-factor/generate-backup-codes` | nobody (email codes are not configured; setup shows the codes from `enable`) | **block** |
| `/oauth2/create-client`, `update-client`, `delete-client`, `get-client`, `get-clients`, `client/rotate-secret`, `client/rotate-keys`, `get-consent`, `get-consents`, `update-consent`, `delete-consent` | nobody (Settings reads consents through the database) | **block** |
| `/oauth2/introspect`, `/oauth2/end-session`, `/oauth2/end-session/confirm`, `/oauth2/public-client`, `/oauth2/public-client-prelogin`, `/token` | no caller found | **block**; first suspects if an AI client cannot connect (see STOP conditions) |

`/.well-known/oauth-protected-resource…` is answered by the MCP plugin's `onRequest` step
(`@better-auth/mcp/dist/index.mjs`, about line 181), before any endpoint or hook runs, so the hook never sees it.

**Not verified during planning:** whether the `before` hook also runs for server-only helpers that have no HTTP
path (the JWT plugin's sign and verify), and what `ctx.path` is for them. Step 2 handles both cases.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Typecheck | `pnpm typecheck` | exit 0 |
| Web unit tests (added by plan 001) | `pnpm --filter @command/web test` | all pass |
| Core tests | `pnpm test` | baseline counts unchanged |

If `pnpm --filter @command/web test` does not exist, plan 001 has not been merged: stop.

## Scope

**In scope** (the only files you should modify):
- `apps/web/src/lib/auth-endpoints.ts` (create)
- `apps/web/src/lib/auth.ts` (the `MANAGED_IN_CONFIG` constant and the `before` hook only)
- `apps/web/src/lib/auth-endpoints.test.ts` (create; or the folder plan 001's `apps/web/vitest.config.ts` collects tests from)
- `docs/security/threat-model.md` (one bullet, step 5)

**Out of scope** (do NOT touch):
- `auth-plugins.ts` and `auth-client.ts`: do not remove plugins. The generated database schema depends on the
  plugin list, and removing one is a separate, riskier change.
- The `rateLimit` block in `auth.ts` (plan 014).
- `app/api/auth/[...all]/route.ts`, `app/.well-known/[...path]/route.ts`, `app/api/mcp/route.ts`.
- Upgrading Better Auth.

## Git workflow

- Branch: `improve/010-sign-in-endpoint-allow-list`, from `improve/integration`.
- One plain sentence per commit, for example:
  `Sign-in endpoints are an allow-list; everything Command does not use answers "not found"`
- Do not push or open a pull request.

## Steps

### Step 1: Rebuild the endpoint list and compare it with the table above

```bash
BA=$(ls -d node_modules/.pnpm/better-auth@1.7.17*/node_modules/better-auth/dist | head -1)
OP=$(ls -d node_modules/.pnpm/@better-auth+oauth-provider@1.7.17*/node_modules/@better-auth/oauth-provider/dist | head -1)
grep -rhoE 'create(Auth|OAuth)Endpoint\("[^"]+"' "$BA/api/routes" "$BA/plugins/username" "$BA/plugins/two-factor" \
  "$BA/plugins/organization" "$BA/plugins/admin" "$BA/plugins/jwt" "$OP" | sed -E 's/.*\("//; s/"$//' | sort -u
```

(The JWT plugin's keys endpoint is defined through a variable and will not appear: it is `/jwks`.) Also re-run
the caller search: `grep -rn "authClient\.\|auth\.api\." apps/web/src`.

**Verify**: every path printed is in the table, and every caller found is on an allowed path. A path that is not
in the table gets a decision by the table's logic (used by the app or by an AI client's OAuth flow → allow;
otherwise block) and a line in your report.

### Step 2: The allow-list module

Create `apps/web/src/lib/auth-endpoints.ts` (no imports from Next, the database or Better Auth, so it is trivially
testable):

```ts
/** Better Auth endpoints Command uses, relative to /api/auth. Everything else is refused (plan 010). */
export const ALLOWED_AUTH_PATHS: ReadonlySet<string> = new Set([ "/ok", "/error", "/get-session", … ]);

/** Endpoints that would change what command.yaml owns. Refused with an explanation instead of "not found". */
export const MANAGED_IN_CONFIG: readonly RegExp[] = [ … moved unchanged from auth.ts … ];

/** Endpoints we looked at and refuse. A path in neither list fails the test in auth-endpoints.test.ts. */
export const BLOCKED_AUTH_PATHS: readonly RegExp[] = [ /^\/organization\//, /^\/admin\//, … ];

export type AuthPathDecision = "allow" | "managed_in_config" | "blocked";
export function decideAuthPath(path: string | undefined): AuthPathDecision
```

`decideAuthPath`: a value that is not a string starting with `/` → `"allow"` (a server-only helper with no HTTP
route cannot be called from outside); a `MANAGED_IN_CONFIG` match → `"managed_in_config"`; a member of
`ALLOWED_AUTH_PATHS` (exact match) → `"allow"`; anything else → `"blocked"`. Order matters: check
`MANAGED_IN_CONFIG` before the allow set.

**Verify**: `pnpm typecheck` → exit 0.

### Step 3: The hook uses it

In `apps/web/src/lib/auth.ts`, import from `./auth-endpoints`, delete the local `MANAGED_IN_CONFIG`, and make the
hook:

```ts
const decision = decideAuthPath(ctx.path);
if (decision === "managed_in_config") throw new APIError("FORBIDDEN", { message: "Accounts, passwords and memberships are managed in command.yaml. Ask whoever runs Command." });
if (decision === "blocked") throw new APIError("NOT_FOUND", { message: "Not found" });
// …the existing /two-factor/disable guard, unchanged…
```

Keep the comment above the old constant (move it to the new module).

**Verify**: `pnpm typecheck` → exit 0; `grep -c "decideAuthPath" apps/web/src/lib/auth.ts` → `2` (import and use).

### Step 4: Tests

Create the test file (see Test plan), then run it.

**Verify**: `pnpm --filter @command/web test` → all pass.

### Step 5: Record it

In `docs/security/threat-model.md`, section "command.yaml (ADR-0007)", bullet "Who can change access": replace
"are rejected in a Better Auth `before` hook. Tested." with: the hook is an allow-list
(`apps/web/src/lib/auth-endpoints.ts`); only the listed sign-in, session, two-factor and OAuth endpoints are
reachable, and a unit test fails when the library exposes an endpoint that is on neither list.

**Verify**: `git status --short` shows only in-scope files.

## Test plan

`apps/web/src/lib/auth-endpoints.test.ts`, plain vitest, no database:

1. **Table test, allowed**: every path in the "allow" rows above returns `"allow"`.
2. **Table test, managed**: `/sign-up/email`, `/sign-in/email`, `/change-password`, `/update-user`,
   `/organization/create`, `/organization/update-member-role`, `/admin/set-role`, `/admin/impersonate-user`
   return `"managed_in_config"`.
3. **Table test, blocked**: `/organization/list-members`, `/organization/get-full-organization`,
   `/organization/list`, `/admin/list-users`, `/is-username-available`, `/list-accounts`, `/sign-in/social`,
   `/two-factor/send-otp`, `/oauth2/get-clients`, `/oauth2/delete-consent`, `/oauth2/introspect`, `/token`, and an
   invented path `/something-new` return `"blocked"`.
4. **No partial matches**: `/get-session/extra`, `/oauth2/tokens`, `/sign-in/username2` are `"blocked"`.
5. **Non-routes**: `undefined` and `""` are `"allow"`.
6. **Nothing unreviewed** (the guard against upgrades): build a bare instance without a database and list its
   endpoints:

   ```ts
   import { betterAuth } from "better-auth";
   import { authPlugins } from "./auth-plugins";
   const instance = betterAuth({ baseURL: "http://localhost:3000", secret: "x".repeat(40), plugins: authPlugins({ publicUrl: "http://localhost:3000", allowDynamicRegistration: true }) });
   const paths = Object.values(instance.api).map((e) => (e as { path?: string }).path).filter((p): p is string => typeof p === "string");
   ```

   Assert that every path is in `ALLOWED_AUTH_PATHS` or matches `MANAGED_IN_CONFIG` or `BLOCKED_AUTH_PATHS`, and
   print the offenders in the failure message. Endpoints carry their path
   (`better-auth/dist/api/to-auth-endpoints.mjs`: `api[key].path = endpoint.path`). **Not verified during
   planning**: that `betterAuth` can be constructed in a test without a database and with these plugins. If it
   throws for a reason unrelated to this plan after one honest attempt (for example a plugin that needs a
   database at construction), replace the instance with a hard-coded copy of step 1's output in the test and say
   so in your report.

## Done criteria

- [ ] `pnpm typecheck` exits 0
- [ ] `pnpm --filter @command/web test` exits 0 and includes the six groups above
- [ ] `pnpm test` still passes with the baseline counts
- [ ] `grep -c "MANAGED_IN_CONFIG" apps/web/src/lib/auth.ts` prints `0` (it moved to the new module)
- [ ] `grep -n "NOT_FOUND" apps/web/src/lib/auth.ts` matches the hook
- [ ] Your report lists any path whose decision differs from this plan's table, with the reason
- [ ] `git status` shows only in-scope files; `plans/README.md` status row updated

## STOP conditions

- The installed Better Auth is not 1.7.17, or step 1 prints more than five paths that are not in the table: the
  table is stale; report the difference instead of deciding dozens of paths yourself.
- `ctx.path` in the hook turns out not to be the endpoint path relative to `/api/auth` (for example it includes
  the `/api/auth` prefix or parameter values). Check by reading how the existing guard compares
  `ctx.path === "/two-factor/disable"`; if the evidence contradicts this plan, stop.
- You find a caller in `apps/web/src` or `packages/mcp` that uses an endpoint the table blocks.
- You are tempted to add an environment switch that turns the allow-list off. Do not.

## Merge note

Plan 014 (wave 3) edits the `rateLimit` block of the same `auth.ts` and adds an `advanced` block. This plan
touches only the constant and the hook. Merge 010 first, as the README orders.

## Deploy notes

**Do not merge on the unit tests alone.** They prove the list is applied, not that the list is complete. Before
merging, the operator must, on a demo instance built from this branch:

1. Sign in with a username and password, with a two-factor code, and with a backup code; sign out.
2. Open Settings → Account: the session list loads; revoke another session.
3. Turn two-factor on and off for a user who is not required to have it.
4. Run `pnpm --filter @command/mcp e2e` (see `docs/deploy.md`).
5. Connect one real AI client (Claude Code is enough) and make one tool call; wait an hour or force a token
   refresh if the client allows it.

If step 4 or 5 fails with a 404 from `/api/auth/…`, the path in the server log is missing from the allow-list:
the blocked rows marked "first suspects" in the table are the likely ones.

## Maintenance notes

- Adding a Better Auth plugin or upgrading the library will fail test 6 until every new endpoint is put on one of
  the three lists. That is the point: decide each one.
- A new feature that needs a blocked endpoint (for example "regenerate backup codes") moves that one path to the
  allow-list in the same change as the UI that uses it.
- Reads that a blocked endpoint offered (members, organizations, users) come from `packages/core`, which applies
  Command's own visibility rules.
