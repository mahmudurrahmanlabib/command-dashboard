# Plan 014: Startup refuses a placeholder secret, and sign-in limits count the real client

> **Executor instructions**: Read `plans/EXECUTOR.md` first, then follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the next step. If anything in the
> "STOP conditions" section occurs, stop and report; do not improvise. When done, update the status row for this
> plan in `plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 4ed936b..HEAD -- apps/web/src/lib/env.ts apps/web/src/lib/auth.ts apps/web/src/instrumentation.ts .env.example docker-compose.yml docs/deploy.md`
> `auth.ts` is expected to have changed (plan 010 rewrote its `before` hook). For the others, compare the
> "Current state" excerpts against the live code (match by content). A real mismatch is a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S–M
- **Risk**: MED (a deployment still using the example secret will refuse to start: intended, but visible)
- **Depends on**: plans/001 (the `apps/web` unit-test setup), plans/010 (same `auth.ts`)
- **Category**: security
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

Two settings fail open today.

**The signing secret.** `BETTER_AUTH_SECRET` signs sessions and encrypts the keys that sign AI clients' access
tokens and every person's two-factor seed. `.env.example` ships it pre-filled with a fixed placeholder, the quick
start says `cp .env.example .env`, and nothing checks the value. An operator who forgets to change it runs with a
secret that is published in the repository: with a copy of the database, anyone can then recover the two-factor
seeds and forge access tokens for any person. The encryption key next to it is left blank in the example and
fails closed; the signing secret should behave the same way.

**Sign-in rate limits.** Ten sign-in or two-factor attempts per minute are allowed per client address. The
address is read from the `X-Forwarded-For` header, and Command never tells the library which proxy to trust. So
directly exposed, a client can name its own address and step around the limit; behind a proxy that appends to the
header, the library finds two addresses, trusts neither, and puts **everyone** in one shared bucket, where one
person's failed attempts lock the whole team out.

After this plan a production server will not start with a missing, short or placeholder secret, and the client
address is configured per deployment with documented values.

## Current state

- `apps/web/src/lib/env.ts` (whole file) passes values through unchecked:

  ```ts
  const publicUrl = (process.env.COMMAND_PUBLIC_URL ?? "http://localhost:3000").replace(/\/$/, "");

  export const env = {
    publicUrl,
    authSecret: process.env.BETTER_AUTH_SECRET,
    mcpEnabled: process.env.COMMAND_MCP_ENABLED !== "false",
    mcpAllowDynamicRegistration: process.env.COMMAND_MCP_ALLOW_DYNAMIC_REGISTRATION !== "false",
    mcpResource: `${publicUrl}/api/mcp`,
  };
  ```

  It is imported by `lib/auth.ts`, `api/mcp/route.ts`, `.well-known/[...path]/route.ts` and two Settings pages.

- `.env.example:15` sets `BETTER_AUTH_SECRET=` to a fixed placeholder sentence. **Do not copy that value into
  code, tests, commits or your report.** `.env.example:19` leaves `COMMAND_ENCRYPTION_KEY=` empty.
  `.env.example:31-34` holds two demo passwords (`DEMO_ADMIN_PASSWORD`, `DEMO_MEMBER_PASSWORD`) that
  `command.demo.yaml:11,16` references as `${DEMO_ADMIN_PASSWORD}` and `${DEMO_MEMBER_PASSWORD}`; the end-to-end
  script falls back to `DEMO_ADMIN_PASSWORD` (`packages/mcp/scripts/e2e-oauth.ts:19`).

- What the library already does
  (`node_modules/.pnpm/better-auth@1.7.17_*/node_modules/better-auth/dist/context/create-context.mjs`, function
  `validateSecret`): it throws when the secret is missing, and when it equals the library's own built-in default
  in production. A secret shorter than 32 characters or with low entropy only logs a warning. A placeholder
  sentence passes.

- `apps/web/src/instrumentation.ts` runs once at server start:

  ```ts
  export async function register() {
    if (process.env.NEXT_RUNTIME !== "nodejs") return;
    const [{ applyConfigOnStartup }, { getDb }] = await Promise.all([import("./lib/config"), import("@command/db")]);
    await applyConfigOnStartup(getDb());
  }
  ```

- `apps/web/src/lib/auth.ts` sets the limits and nothing about addresses (no `advanced` key exists in the file):

  ```ts
  rateLimit: {
    enabled: true,
    window: 60,
    max: 120,
    customRules: {
      "/sign-in/username": { window: 60, max: 10 },
      "/two-factor/verify-totp": { window: 60, max: 10 },
      "/two-factor/verify-backup-code": { window: 60, max: 10 },
    },
  },
  ```

- How the library finds the address (read during planning, version 1.7.17):
  - Options (`@better-auth/core/dist/types/init-options.d.mts`, under `advanced.ipAddress`):
    `ipAddressHeaders?: string[]` (default `["x-forwarded-for"]`; "list only ones your proxy or server code
    sets"), `trustedProxies?: string[]` (addresses or CIDR ranges; "a forwarded IP chain is walked right to left,
    trusted hops are skipped, and the first untrusted address is the client IP. Unset trusts only single-value
    IP headers"), `ipv6Subnet`, `disableIpTracking`.
  - `@better-auth/core/dist/utils/ip.mjs`, `getIPFromHeader`: without `trustedProxies`, a header with more than
    one address resolves to no address.
  - `better-auth/dist/api/rate-limiter/index.mjs`: no address → the key `"no-trusted-ip"`, one bucket per path
    for all clients, with a logged warning.
  - Next fills the header from the socket only when the client sent none
    (`next/dist/server/base-server.js`: `req.headers['x-forwarded-for'] ??= …remoteAddress`).

- Every environment variable the code reads (grep of `process.env.` in `apps/web`, `packages/*`, `docker/`):
  `BETTER_AUTH_SECRET`, `COMMAND_CONFIG`, `COMMAND_ENCRYPTION_KEY`, `COMMAND_ICON_SEARCH`,
  `COMMAND_MCP_ALLOW_DYNAMIC_REGISTRATION`, `COMMAND_MCP_ENABLED`, `COMMAND_PUBLIC_URL`, `DATABASE_URL`,
  `DEMO_ADMIN_PASSWORD`, `TEST_DATABASE_URL`, `E2E_USERNAME`, `E2E_PASSWORD`, `E2E_SCOPES`, `E2E_PROPOSE`.
  `docker-compose.yml` adds `POSTGRES_PASSWORD`, `COMMAND_PORT`, `CLOUDFLARE_TUNNEL_TOKEN`. The settings table in
  `docs/deploy.md:31-38` lists only six of these.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Typecheck | `pnpm typecheck` | exit 0 |
| Web unit tests (added by plan 001) | `pnpm --filter @command/web test` | all pass |
| Core tests | `pnpm test` | baseline counts unchanged |
| Production build | `pnpm build` | exit 0 with **no** `.env` present. Not re-run during planning |

## Scope

**In scope** (the only files you should modify):
- `apps/web/src/lib/env.ts`
- `apps/web/src/lib/env.test.ts` (create; or the folder plan 001's `apps/web/vitest.config.ts` collects from)
- `apps/web/src/instrumentation.ts` (one call, step 2)
- `apps/web/src/lib/auth.ts` (add the `advanced.ipAddress` block only)
- `.env.example`
- `docker-compose.yml` (comments only)
- `docs/deploy.md`

**Out of scope** (do NOT touch):
- The default database password in `docker-compose.yml` (`${POSTGRES_PASSWORD:-command}`). The database
  publishes no port and the quick start depends on the default. See Maintenance notes.
- The `before` hook and endpoint lists in `auth.ts` (plan 010).
- The rate-limit numbers themselves, and any per-account lockout (not planned).
- `README.md` (plan 018 owns it), `command.demo.yaml`, `packages/mcp/scripts/e2e-oauth.ts`.

## Git workflow

- Branch: `improve/014-secret-and-rate-limit-fail-closed`, from `improve/integration`.
- One plain sentence per commit, for example:
  `A production server refuses to start with a placeholder secret; the client address is configurable`
- Do not push or open a pull request.

## Steps

### Step 1: Pure, testable settings

Before editing `.env.example`, compute the fingerprint of the current placeholder (you will need it once; the
command prints only a hash):

```bash
node -e 'const m=require("fs").readFileSync(".env.example","utf8").match(/^BETTER_AUTH_SECRET=(.*)$/m);console.log(require("crypto").createHash("sha256").update(m[1]).digest("hex"))'
```

Rewrite `apps/web/src/lib/env.ts` so that it exports:

```ts
/** Reads deployment settings from an environment. Never throws: `next build` imports this without any settings. */
export function readEnv(source: Record<string, string | undefined> = process.env): { publicUrl; authSecret; mcpEnabled; mcpAllowDynamicRegistration; mcpResource; clientIpHeaders?: string[]; trustedProxies?: string[] }

/** What is wrong with these settings for a production server. Empty when it is safe to start. */
export function deploymentProblems(source: Record<string, string | undefined> = process.env): string[]

/** Called once at server start. Production: throws, listing every problem. Otherwise: warns. */
export function assertDeploymentEnv(source = process.env): void

export const env = readEnv();
```

`env` keeps every field it has today, so no importer changes. New fields: `clientIpHeaders` from
`COMMAND_CLIENT_IP_HEADER` (comma-separated, lowercased, trimmed; `undefined` when unset) and `trustedProxies`
from `COMMAND_TRUSTED_PROXIES` (comma-separated, trimmed; `undefined` when unset).

`deploymentProblems` reports, as plain sentences that name the variable and the fix:
- `BETTER_AUTH_SECRET` missing or empty; shorter than 32 characters; or whose SHA-256 equals the constant
  `EXAMPLE_SECRET_SHA256` (the hash you just computed, stored as a hex string with a comment saying what it is).
  A hash is used because once the example is blanked there is no file to read the old text from, and keeping the
  text in source would keep a known secret in the repository. Message: generate one with `openssl rand -base64 32`.
- Each `COMMAND_TRUSTED_PROXIES` entry that is not an IP address or `address/prefix` (use `isIP` from `node:net`
  on the address part; prefix 0–32 for IPv4, 0–128 for IPv6). The library silently drops entries it cannot
  parse, which would fail open.
- Each `COMMAND_CLIENT_IP_HEADER` entry that is not a header name (`/^[a-z0-9-]+$/`).

`assertDeploymentEnv`: do nothing when `source.NEXT_PHASE === "phase-production-build"` (Next's constant for
`next build`, `next/dist/shared/lib/constants.js`). When `source.NODE_ENV === "production"` and there are
problems, throw `new Error("Command cannot start:\n- " + problems.join("\n- "))`. Otherwise `console.warn` each.
Never include the secret's value in a message.

**Verify**: `pnpm typecheck` → exit 0.

### Step 2: Check at server start

In `apps/web/src/instrumentation.ts`, after the `NEXT_RUNTIME` guard and **before** the config is applied:

```ts
const { assertDeploymentEnv } = await import("./lib/env");
assertDeploymentEnv();
```

Update the file's doc comment to say startup also checks the deployment settings.

**Verify** (not verified during planning; use a free port, never 3000, 3100 or 3101):

```bash
pnpm build
BETTER_AUTH_SECRET=short NODE_ENV=production pnpm --filter @command/web exec next start --port 3199
```

→ the process prints `Command cannot start:` with the "shorter than 32 characters" line and does not serve
requests. Stop it if it keeps running. Then confirm the build itself was not affected: `pnpm build` exited 0 with
no secret set.

### Step 3: Tell the library where the client address comes from

In `apps/web/src/lib/auth.ts`, next to `rateLimit`, add (only when at least one of the two is set, so the
library's defaults apply otherwise):

```ts
// Which header carries the client's address, and which proxies may append to it (docs/deploy.md).
// Without this, a proxied deployment shares one rate-limit bucket between everyone.
...(env.clientIpHeaders || env.trustedProxies
  ? { advanced: { ipAddress: { ...(env.clientIpHeaders ? { ipAddressHeaders: env.clientIpHeaders } : {}), ...(env.trustedProxies ? { trustedProxies: env.trustedProxies } : {}) } } }
  : {}),
```

**Verify**: `pnpm typecheck` → exit 0 (the option names are type-checked against the installed library).

### Step 4: The example file, Compose comments and the deploy guide

`.env.example`:
- Leave `BETTER_AUTH_SECRET=` empty, with the same "Generate one with: openssl rand -base64 32" comment.
- Add, commented out and explained in one line each: `COMMAND_CLIENT_IP_HEADER`, `COMMAND_TRUSTED_PROXIES`,
  `COMMAND_PORT`, `POSTGRES_PASSWORD`, `CLOUDFLARE_TUNNEL_TOKEN`.
- Turn the demo block into commented lines: keep the two existing lines exactly, prefixed with `# `, under the
  heading `# Demo only. Uncomment for a local demo (command.demo.yaml + pnpm db:seed:demo). Never set these on a real instance.`

`docker-compose.yml`: in the comment above the `tunnel` service add one line:
`#   Also set COMMAND_CLIENT_IP_HEADER=cf-connecting-ip in .env so sign-in limits count each visitor (docs/deploy.md).`

`docs/deploy.md`:
- Complete the "Settings (`.env`)" table with every variable listed in "Current state" (purpose in one sentence
  each; mark `TEST_DATABASE_URL` and the `E2E_*` ones "development only").
- Add a section "## Sign-in limits and the client address" with this table and one sentence on why it matters:

  | Deployment | Set |
  |---|---|
  | Cloudflare Tunnel (the `tunnel` profile) | `COMMAND_CLIENT_IP_HEADER=cf-connecting-ip`. Also keep port 3000 off the network (`COMMAND_PORT=127.0.0.1:3000`), or anyone who reaches it directly can send that header |
  | Your own reverse proxy (Caddy, Traefik, nginx) | `COMMAND_TRUSTED_PROXIES=` the proxy's address or its Docker network range, as the web container sees it. The proxy must add the client to `X-Forwarded-For` (they do by default) |
  | Direct, on a trusted network or `localhost` | Nothing. The limit is best-effort: a client that sends its own `X-Forwarded-For` is counted under that address. Put a proxy in front before exposing Command to the internet |

- In "Local development", after `cp .env.example .env`, add the secret-generation line already used in the Docker
  section, and a comment line: `# uncomment the demo block in .env (demo passwords for command.demo.yaml)`.

**Verify**: `grep -c '^BETTER_AUTH_SECRET=$' .env.example` → `1`; `grep -c '^DEMO_' .env.example` → `0`;
`grep -c '^# DEMO_' .env.example` → `2`; `docker compose config -q` → exit 0 if Docker is available (optional;
it needs a `.env` file, so create an empty one for the check and delete it after).

### Step 5: Tests

Create `apps/web/src/lib/env.test.ts` (see Test plan).

**Verify**: `pnpm --filter @command/web test` → all pass; `pnpm test` → baseline unchanged.

## Test plan

`apps/web/src/lib/env.test.ts`, plain vitest. Pass explicit objects to the functions; never mutate `process.env`.
Build test secrets in the test (`"a".repeat(40)`), never from a real value.

- `readEnv({})` returns the defaults (`publicUrl` `http://localhost:3000`, MCP enabled, no address settings).
- `readEnv` strips a trailing slash from `COMMAND_PUBLIC_URL` and derives `mcpResource`.
- `readEnv` splits `COMMAND_TRUSTED_PROXIES="10.0.0.1, 172.18.0.0/16"` into two entries and lowercases
  `COMMAND_CLIENT_IP_HEADER="CF-Connecting-IP"`.
- `deploymentProblems`: missing secret → one problem naming `BETTER_AUTH_SECRET`; a 10-character secret → the
  length problem; a 40-character secret → none.
- The placeholder: the old text must not appear in a test either, so test the mechanism. Give
  `deploymentProblems` an optional second argument `{ exampleSecretSha256 }` that defaults to the real constant;
  in the test pass the hash of a 40-character string made up there and assert that exactly that string is
  rejected as "the example value" while a different 40-character string is accepted.
- Bad proxy entries (`"not-an-ip"`, `"10.0.0.0/99"`) and a bad header name (`"x forwarded"`) are each reported.
- `assertDeploymentEnv({ NODE_ENV: "production" })` throws and the message contains no secret value;
  `assertDeploymentEnv({ NODE_ENV: "production", NEXT_PHASE: "phase-production-build" })` does not throw;
  `assertDeploymentEnv({ NODE_ENV: "development" })` does not throw.

## Done criteria

- [ ] `pnpm typecheck` exits 0
- [ ] `pnpm --filter @command/web test` exits 0 with at least 9 new tests in `env.test.ts`
- [ ] `pnpm test` still passes with the baseline counts
- [ ] `pnpm build` exits 0 with no `BETTER_AUTH_SECRET` set
- [ ] `grep -c '^BETTER_AUTH_SECRET=$' .env.example` prints `1`
- [ ] `grep -c "assertDeploymentEnv" apps/web/src/instrumentation.ts` prints at least `1`
- [ ] `grep -c "ipAddress" apps/web/src/lib/auth.ts` prints at least `1`
- [ ] `grep -c "COMMAND_TRUSTED_PROXIES" docs/deploy.md` prints at least `2`
- [ ] The old placeholder text appears nowhere in the tree (the command reads it from the planned-at commit and
      prints only a count):
      `OLD=$(git show 4ed936b:.env.example | grep '^BETTER_AUTH_SECRET=' | cut -d= -f2-); git grep -nF -- "$OLD" -- . ':!plans' | wc -l`
      prints `0`
- [ ] `git status` shows only in-scope files; `plans/README.md` status row updated

## STOP conditions

- `advanced.ipAddress.ipAddressHeaders` or `trustedProxies` do not type-check against the installed Better Auth
  (the option names changed): report the names you find in
  `node_modules/.pnpm/@better-auth+core@*/node_modules/@better-auth/core/dist/types/init-options.d.mts` and stop
  that step; finish the secret half.
- In step 2 the server starts and serves requests despite the thrown error (Next swallowed it). Do not move the
  check into request handling. Report what the process printed.
- `pnpm build` fails because of the new check. The build must never need a secret.
- `.env.example` at commit `4ed936b` has no non-empty `BETTER_AUTH_SECRET=` line (the fingerprint command in
  step 1 prints the hash of an empty string, `e3b0c442…`): someone already blanked it. Skip the fingerprint
  constant and the placeholder check, keep the rest, and say so.

## Merge note

Plan 010 rewrote the `before` hook in the same `auth.ts`; this plan adds a separate `advanced` block. Plan 023
(wave 4) adds the scheduler start to `instrumentation.ts` after the lines this plan adds; keep the settings check
first.

## Deploy notes

- **Before upgrading a real instance**, check its `.env`: if `BETTER_AUTH_SECRET` is still the old example text,
  the server will now refuse to start. Generate a real one (`openssl rand -base64 32`). Changing the secret signs
  everyone out, invalidates AI clients' tokens, and makes stored two-factor enrollments unreadable: reset
  two-factor for each person with the SQL in `docs/deploy.md` and have them enroll again.
- Set the client-address variable for your deployment from the new table in `docs/deploy.md`, then check the
  server log on first sign-in: the library's warning about "a single shared per-path bucket" must not appear.
- After this, run the MCP end-to-end script once (`docs/deploy.md`).

## Maintenance notes

- Add every new environment variable to `readEnv`, to `.env.example` and to the settings table in the same change.
- Deferred on purpose: the Compose default database password. The database is reachable only inside the Compose
  network. If the `db` service ever publishes a port, make `POSTGRES_PASSWORD` required (`${POSTGRES_PASSWORD:?}`).
- Deferred on purpose: a per-account failed-attempt counter. Address-based limits cannot stop a slow guess spread
  over many addresses; two-factor is the control for that today.
- A reviewer should confirm no log line or error message can print the secret, and that the check runs before
  `applyConfigOnStartup`.
