# Plan 015: The MCP tools and the web route handlers have automated tests

> **Executor instructions**: Read `plans/EXECUTOR.md` first. Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the next step. If anything in "STOP
> conditions" occurs, stop and report; do not improvise. When done, update this plan's row in `plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 4ed936b..HEAD -- packages/mcp apps/web/src/app/api apps/web/src/lib/session.ts apps/web/vitest.config.ts packages/core/test/setup.ts`
> Plans 001 and 003 are expected to have changed `packages/core/test/setup.ts`, `apps/web/vitest.config.ts`,
> `apps/web/src/lib/session.ts` and the three route files. That is not drift: read those files as they are now.
> A change to `packages/mcp/src/index.ts` that removes or renames a tool listed below **is** drift.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: LOW (tests and test tooling only)
- **Depends on**: 001, 003
- **Category**: tests
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

The MCP server is how an AI assistant reads and proposes changes, and three route handlers are the only HTTP
doors besides sign-in. Core has tests for the rules behind them, but the adapter layer has none: nothing would
fail if a tool stopped passing the caller's principal to core, if an approve tool appeared, if the media route
lost its sandboxing headers, or if the MCP endpoint stopped honoring its off switch. The only check today is a
manual script that needs a running server and a seeded demo. After this plan those properties are tested on
every `pnpm verify`.

## Current state

- `packages/mcp/src/index.ts` exports `createCommandMcpServer({ db, principal, publicUrl })` (line 56). It
  registers exactly eight tools: `get_organizing_context`, `search_resources`, `get_resource`,
  `list_dashboards`, `get_dashboard`, `get_widget_types`, `propose_changes`, `get_change_status`. Every handler
  goes through `run()` (lines 65–79), which turns a `CommandError` into
  `{ isError: true, content: [{ type: "text", text: "<code>: <message>" }] }` and a success into
  `{ content, structuredContent }`. Read tools add `untrustedFields` (a sentence telling the AI that names,
  descriptions, URLs and metadata are data). `changeSetOut` (lines 227–248) returns `changeSetId`, `status`,
  `reviewUrl`, `valid`, `preview`, `errors`, `note` (on a deduplicated retry) and `nextStep`.
- `packages/mcp/package.json`: no `test` script, no vitest. `devDependencies` already has
  `"@modelcontextprotocol/client": "2.4.0"`. `packages/mcp/tsconfig.json` includes `["src", "scripts"]`.
- **Calling tools in-process works and was run during planning** against the test database, with this shape:

  ```ts
  import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
  const server = createCommandMcpServer({ db, principal, publicUrl: "http://command.test" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "command-test", version: "0.0.0" });
  await client.connect(clientSide);
  const tools = await client.listTools();                                  // 8 tools
  const res = await client.callTool({ name: "get_resource", arguments: { resourceId: "res_doesnotexist0000" } });
  // res.isError === true, res.content[0].text === "not_found: Resource not found"
  ```

  `InMemoryTransport` is exported by both `@modelcontextprotocol/client` and `@modelcontextprotocol/server`
  2.4.0. `packages/mcp/scripts/e2e-oauth.ts:120-130` shows the same `Client` and `callTool` usage over HTTP.
- `packages/core/test/setup.ts` is the vitest global setup that resets and migrates the test database and
  exports `TEST_DB_URL`. `packages/core/vitest.config.ts` sets `globalSetup`, `fileParallelism: false`,
  `testTimeout: 20_000`. Plan 001 made the root `pnpm test` run packages one at a time, which is what lets a
  second package reset the same database safely.
- `apps/web/src/app/api/media/[id]/route.ts` (at `4ed936b`): rejects an id not matching `/^med_[a-z0-9]{16}$/`
  with 404 and `Cache-Control: no-store` before any session lookup; 404 without a session; otherwise calls
  core `getMedia` and answers with `Content-Type` from the row, `X-Content-Type-Options: nosniff`,
  `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`, `X-Frame-Options: DENY`,
  `Referrer-Policy: no-referrer`, `Content-Disposition: inline`,
  `Cache-Control: private, max-age=31536000, immutable`; a core `not_found` becomes 404.
- `apps/web/src/app/api/mcp/route.ts` (at `4ed936b`), in `handle()`: 404 when `env.mcpEnabled` is false; then
  `hostHeaderValidationResponse(request, allowedHosts)` (403 for a Host that is not the public URL's hostname,
  `localhost`, `127.0.0.1` or `[::1]`); then the handler wrapped by `requireMcpAuth` from `@better-auth/mcp`.
- **Feasibility, tried during planning in a throwaway vitest project**: both route modules load and behave
  under vitest when these are mocked: `@/lib/auth` (an object with `api.getSession`), `@/lib/env` (a plain
  mutable `env` object), `next/headers` (`headers: async () => new Headers()`), and, for the MCP route,
  `@better-auth/mcp` (`requireMcpAuth: () => async () => new Response("reached", { status: 299 })`). Without the
  last mock the module fails at import, because the real `requireMcpAuth` uses the auth instance immediately.
  Node's `Request` keeps a `host` header you set. `/api/search` is left out: after plan 003 it is a thin call
  into the shared session helper and core functions that already have tests.
- Plan 003 changed how these routes obtain the caller's principal (one shared helper instead of building it in
  each route). The mocks above name the modules as of `4ed936b`; mock whichever module the route imports now.

## Commands you will need

| Purpose | Command | Expected |
|---|---|---|
| MCP tests | `pnpm --filter @command/mcp test` | all pass (script added in step 1) |
| Web tests | `pnpm --filter @command/web test` | plan 001's 3 tests plus yours |
| Everything | `pnpm verify` | exit 0 |
| Install after a `package.json` change | `pnpm install` | exit 0, lockfile updated |

## Scope

**In scope**:
- `packages/mcp/package.json`, `packages/mcp/tsconfig.json`, `pnpm-lock.yaml`
- Create `packages/mcp/vitest.config.ts`, `packages/mcp/test/setup.ts`, `packages/mcp/test/tools.test.ts`
- Create `apps/web/test/media-route.test.ts`, `apps/web/test/mcp-route.test.ts`
- `plans/README.md` (your status row only)

**Out of scope**:
- `packages/mcp/src`, `apps/web/src`, `packages/core`. If a test shows a defect, report it; do not fix it.
- `packages/mcp/scripts/e2e-oauth.ts`. It stays the operator's end-to-end check.
- Tests of sign-in, consent and the OAuth endpoints. They need a real Better Auth instance; the end-to-end
  script covers them, and plan 010 tests its endpoint list as plain data.

## Git workflow

- Branch `improve/015-mcp-and-route-handler-tests` from `improve/integration`.
- Commit after step 2 and after step 3. Message is one plain sentence, e.g.
  `The MCP tools are tested in-process against the test database`.
- Do not push.

## Steps

### Step 1: Test tooling in `packages/mcp`

1. `packages/mcp/package.json`: add script `"test": "vitest run"` and devDependency `"vitest": "5.1.0"` (the
   version core pins). If a test needs a query filter (`eq`), also add `"drizzle-orm": "0.45.4"` as a
   devDependency; prefer asserting through tool results so it is not needed. Run `pnpm install`.
2. Create `packages/mcp/test/setup.ts` with one line, so both packages share one reset-and-migrate routine:
   `export { default, TEST_DB_URL } from "../../core/test/setup";`
3. Create `packages/mcp/vitest.config.ts`, a copy of `packages/core/vitest.config.ts` (same three settings,
   `globalSetup: ["./test/setup.ts"]`).
4. `packages/mcp/tsconfig.json`: `"include": ["src", "scripts", "test"]`.

**Verify**: `pnpm typecheck` → exit 0. (No test file exists yet; `vitest run` with no files exits non-zero,
which is expected until step 2.)

### Step 2: `packages/mcp/test/tools.test.ts` (id prefix `mt`)

Seed in `beforeAll` (model on `packages/core/test/overview.test.ts`): users `usr_mtadmin` (`role: "admin"`) and
`usr_mtmember`; organizations A and B where the admin is `owner` of both and the member is `member` of B only;
organization C where the admin is `owner` and an `organization_settings` row sets `aiAccess: "off"`; a product,
a resource and a dashboard in A; a resource in C; one ownerless connection with two unassigned resources, one
of which has a description that reads like an instruction to an AI (inert text of your own, for example a
sentence asking to assign everything to another organization).

Write a helper `connect(principal)` using the in-process shape from "Current state", one fresh server per
principal as the real route does, and close every client in `afterAll`. Principals are
`{ userId, via: "mcp", clientId: "client_mt", scopes: new Set([...]), isInstanceAdmin }`. Tests:

- **Tool surface.** `listTools()` returns exactly the eight names above, and none matches `/approve|apply/i`.
- **Scopes limit reads and writes.** With only `resource:read`: `search_resources { unassigned: true }` has
  `total` 0; `list_dashboards` returns none; `propose_changes` with one `create_product` in A returns `status:
  "invalid"`, `valid: false` and a non-empty `errors`.
- **An organization with AI access off is invisible.** With every scope: `get_organizing_context` lists A and B
  but not C; `search_resources { organizationId: C }` has `total` 0; `get_resource` for C's resource is an
  error whose text starts with `not_found:`.
- **Proposals wait for a person.** With every scope, `propose_changes` (an `assign_resource` of an unassigned
  resource into A, with an `idempotencyKey`) returns `status: "pending"`, `valid: true`, and a `reviewUrl`
  starting with the `publicUrl` you passed plus `/inbox/`. The same call again returns the same `changeSetId`
  and a `note`. `get_change_status` says `pending`. `search_resources { unassigned: true }` still returns that
  resource.
- **Ids the caller cannot see read as not found.** As the member: `get_resource` for A's resource returns the
  identical error text as for a resource id that does not exist; `get_dashboard` for A's dashboard and
  `get_change_status` for the admin's change set are `not_found` errors.
- **Third-party text is data.** `get_organizing_context`, `search_resources` and `get_resource` each include a
  non-empty `untrustedFields`; the instruction-like description comes back unchanged in the resource's
  `description`; after those calls the resource is still unassigned.
- **Links.** `get_dashboard` returns `dashboard.link` equal to `<publicUrl>/d/<id>`, the layout, and `revision`.

**Verify**: `pnpm --filter @command/mcp test` → 1 file, all pass. `pnpm test` → core, then mcp, then web, all
pass, with no test in one package failing because another reset the database mid-run.

### Step 3: Route handler tests in `apps/web/test/`

Read both route files as they are now. Put the `vi.mock` calls at the top of each test file and import the
route with `await import("@/app/api/…/route")` inside the tests.

`media-route.test.ts`: mock the module(s) the route gets the session or principal from, `next/headers` if the
route still calls it, and `@command/core` partially
(`vi.mock("@command/core", async (orig) => ({ ...(await orig()), getMedia: vi.fn(), AuthContext: { load: vi.fn(async () => ({})) } }))`;
drop the `AuthContext` part if the route no longer loads it itself). Tests:

- an id of the wrong shape (`"nope"`, `"med_SHORT"`, `"../x"`) → 404, `Cache-Control: no-store`, and the
  session mock was **not** called
- a well-formed id with no session → 404
- a well-formed id, a session, and `getMedia` resolving `{ contentType: "image/png", bytes, sha256 }` → 200,
  the body equals the bytes, and every header listed in "Current state" has exactly that value
- `getMedia` rejecting with core's `notFound("Image")` → 404

`mcp-route.test.ts`: mock `@/lib/env` with a mutable object (`publicUrl: "http://command.test"`, `mcpEnabled:
true`, `mcpResource: "http://command.test/api/mcp"`, plus any other field `env.ts` has now), `@/lib/auth`, and
`@better-auth/mcp` as shown in "Current state". Tests, each sending
`new Request("http://command.test/api/mcp", { method: "POST", headers: { host } })` to the exported `POST`:

- Host `command.test` → the marker response (status 299): the request passed both gates
- Host `localhost:3000` → 299 (ports are ignored, loopback is allowed)
- Host `evil.test` → 403; no Host header → 403
- with `env.mcpEnabled = false`, Host `command.test` → 404; `GET` and `DELETE` answer 404 too. Reset the flag
  in `afterEach`.

**Verify**: `pnpm --filter @command/web test` → 3 files pass. `pnpm verify` → exit 0.

## Test plan

Steps 2 and 3 are the test plan. The MCP file follows `packages/core/test/overview.test.ts` for seeding and
cleanup; the route files follow `apps/web/test/setup.test.ts` from plan 001 for imports and layout. Never
assert a count over a whole table; filter by your `mt` ids.

## Done criteria

- [ ] `pnpm --filter @command/mcp test` exits 0 and covers the seven groups in step 2
- [ ] `pnpm --filter @command/web test` exits 0 with `media-route.test.ts` and `mcp-route.test.ts` passing
- [ ] `pnpm verify` exits 0
- [ ] `git diff --stat improve/integration...HEAD -- packages/mcp/src apps/web/src packages/core` is empty
- [ ] `plans/README.md` row for 015 is `DONE`

## STOP conditions

- `listTools()` returns a tool whose name suggests approving or applying, or a tool count other than eight
  while `plans/README.md` shows plan 022 is not `DONE`. Report the list.
- The member principal can read anything of organization A, or organization C is visible with AI access off.
  That is a real defect; report the exact call and result.
- The media route cannot be imported under vitest after plan 003's changes without a real database or a real
  Better Auth instance, and two attempts at mocking the module it now imports fail. Report which import blocks
  it; leave that test file out rather than weakening the others.
- The root `pnpm test` runs the core and mcp test runs at the same time (interleaved output and failures that
  vanish when each package runs alone). Plan 001's `--workspace-concurrency=1` is missing; stop and report.
- A response header on `/api/media/[id]` differs from the list in "Current state" and plan 003's diff did not
  change it on purpose.

## Deploy notes

None. The end-to-end script (`pnpm --filter @command/mcp e2e`) is still the operator's check for the full
OAuth sign-in path; these tests do not replace it.

## Maintenance notes

- Plan 022 adds health reads over MCP. It adds tool names to the "tool surface" test and should add its own
  cases to `tools.test.ts`, including `untrustedFields` for incident titles.
- Any plan that adds a tool must add it to the exact-list assertion. That friction is intended: the list is
  the reviewable statement of what an AI can do.
- If the MCP SDK is upgraded, the in-process pair (`InMemoryTransport.createLinkedPair`) is the piece to
  re-check first.
- Reviewers: read what each test asserts. A test that only checks `isError` without the `not_found:` prefix
  would pass on an `internal_error`, which proves nothing.
