# Plan 001: One command and CI prove the whole repository works, and tests cannot wipe a real database

> **Executor instructions**: Read `plans/EXECUTOR.md` first. Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the next step. If anything in "STOP
> conditions" occurs, stop and report; do not improvise. When done, update this plan's row in `plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 4ed936b..HEAD -- package.json apps/web/package.json apps/web/tsconfig.json packages/core/test/setup.ts packages/core/vitest.config.ts docs/deploy.md CLAUDE.md .github`
> If any of these changed since this plan was written, compare the "Current state" excerpts against the live
> code before proceeding. A mismatch in an excerpt is a STOP condition.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: LOW
- **Depends on**: none
- **Category**: tests, dx
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

Today nothing answers "is the repository green?" in one step. Typecheck and tests are separate commands, only
`packages/core` has tests, there is no CI, and nothing runs on a push. The test setup also drops the whole
`public` schema of whatever database `TEST_DATABASE_URL` names, with no check that it is a test database: one
wrong environment variable wipes the owner's working data. After this plan, `pnpm verify` is the one command,
GitHub Actions runs it (plus a production build) on every push, the setup refuses any database that is not
plainly a test database, and `apps/web` has a place for unit tests that later plans (004, 010, 014, 015) use.

## Current state

- `package.json` (root), scripts at lines 9–20. No `verify`. `test` is `pnpm -r --if-present test`:

  ```json
  "typecheck": "pnpm -r typecheck",
  "test": "pnpm -r --if-present test",
  ```

- `packages/core/test/setup.ts` (whole file, 17 lines) is the vitest global setup. Line 7 and lines 10–12:

  ```ts
  export const TEST_DB_URL = process.env.TEST_DATABASE_URL ?? "postgres://command:command@localhost:5432/command_test";

  export default async function setup() {
    const { db, pool } = createDb(TEST_DB_URL);
    await db.execute(sql`drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;`);
  ```

  Every test file imports `TEST_DB_URL` from `./setup`. Keep that export.
- `packages/core/vitest.config.ts`: `globalSetup: ["./test/setup.ts"]`, `fileParallelism: false`,
  `testTimeout: 20_000`. `packages/core/package.json` pins `"vitest": "5.1.0"` and has `"test": "vitest run"`.
- `apps/web/package.json` has no `test` script and no vitest. `apps/web/tsconfig.json` line 13 includes only
  `next-env.d.ts`, `src/**/*.ts`, `src/**/*.tsx` and the `.next` type folders, so `apps/web/scripts/command.ts`
  (the `pnpm command` CLI) and `apps/web/scripts/seed-demo.ts` are never typechecked. During planning both were
  typechecked with a throwaway config that added `scripts/**/*.ts`: **they pass with no errors today.**
- `apps/web/src/lib/utils.ts` exports `cn(...inputs)` (clsx + tailwind-merge).
  `apps/web/src/lib/config-status.ts` exports `configStatus()` and `setConfigStatus(status)`, a pure get/set on
  `globalThis`. These two are what the first web test exercises.
- Four web modules start with `import "server-only";` (`src/lib/session.ts`, `src/lib/shell-data.ts`,
  `src/lib/icon-search.ts`, `src/app/(app)/settings/ai-clients.ts`). Outside a React Server bundle that package's
  default entry throws on import, so a test that imports any server module needs it replaced by an empty stub.
- There is no `.github/` directory. `docker-compose.yml` uses `postgres:17-alpine3.22`; the `Dockerfile` uses
  Node 24; root `package.json` has `"packageManager": "pnpm@10.33.0"`.
- `docs/deploy.md` "Local development" (line 62 on) lists `pnpm test  # integration tests (needs a command_test
  database)` and never mentions `TEST_DATABASE_URL`. `CLAUDE.md` "Commands" lists `pnpm typecheck` and `pnpm test`.
- Test databases that exist on the owner's machine and must keep working: `command_test`, `command_test_main`,
  `command_test_home`, `command_test_organize`, `command_test_catalog`, `command_test_admin`. The working
  database that must be refused is `command`.

## Commands you will need

| Purpose | Command | Expected |
|---|---|---|
| Typecheck | `pnpm typecheck` | exit 0 |
| All tests | `pnpm test` | core: 9 files, 69 tests pass at baseline, plus yours |
| One core file | `pnpm --filter @command/core exec vitest run test/setup-guard.test.ts` | all pass |
| Install after a `package.json` change | `pnpm install` | exit 0, `pnpm-lock.yaml` updated |
| Web tests (after step 3) | `pnpm --filter @command/web test` | not verified during planning; see step 3 |
| Parse the workflow file | `cd packages/core && node --input-type=module -e "import {parse} from 'yaml'; import {readFileSync} from 'node:fs'; const d = parse(readFileSync('../../.github/workflows/ci.yml','utf8')); console.log(Object.keys(d.jobs).join(','))"` | prints the job names (this command form was run during planning against `docker-compose.yml`) |
| Production build | `pnpm build` | exit 0 (not re-run during planning; needs no database and no `.env`) |

## Scope

**In scope** (the only files you may create or modify):
- `package.json` (root), `pnpm-lock.yaml`
- `packages/core/test/setup.ts`, `packages/core/test/setup-guard.test.ts` (create)
- `apps/web/package.json`, `apps/web/tsconfig.json`, `apps/web/vitest.config.ts` (create),
  `apps/web/test/stubs/server-only.ts` (create), `apps/web/test/setup.test.ts` (create)
- `.github/workflows/ci.yml` (create)
- `docs/deploy.md`, `CLAUDE.md`
- `plans/README.md` (your status row only)

**Out of scope**:
- Any file under `apps/web/src` or `packages/*/src`. This plan adds tooling, not behavior.
- The existing nine test files in `packages/core/test/`. Plan 009 makes them order-independent.
- A linter or formatter. Plan 019 adds lint and extends `verify` and CI.
- `packages/mcp` tests. Plan 015 adds them.

## Git workflow

- Branch `improve/001-verify-ci-and-test-database-guard` from `improve/integration`.
- One commit per step group. Message is one plain sentence, e.g.
  `Tests refuse to reset a database that is not a test database`.
- Do not push.

## Steps

### Step 1: The test setup refuses a database that is not a test database

In `packages/core/test/setup.ts`, add two exported pure functions above `setup()` and call the guard as the
first line of `setup()`, before `createDb`:

```ts
/** The database name in a connection URL: "command_test" in "postgres://…/command_test?sslmode=…". */
export function databaseName(url: string): string {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
}

/** Tests drop the whole schema, so anything that isn't plainly a test database is refused. */
export function assertTestDatabase(url: string): void {
  const name = databaseName(url);
  if (name === "command" || !/(^|_)test(_|$)/.test(name)) {
    throw new Error(`Refusing to reset the database "${name}". Tests only run against a database whose name contains "test" as a whole word, such as command_test. Check TEST_DATABASE_URL.`);
  }
}
```

The error message must name the database and must not print the URL (it contains a password). Create
`packages/core/test/setup-guard.test.ts` (no database access; it imports the two functions from `./setup`):

- accepts `command_test`, `command_test_main`, `command_test_home`, `test`, `my_test_db`
- rejects `command`, `postgres`, an empty name, `command_testing`, `contest`, `latest`
- `databaseName` ignores a query string and decodes `%5F`

**Verify**: `pnpm --filter @command/core exec vitest run test/setup-guard.test.ts` → all pass. Then `pnpm test`
→ 10 files pass (the default URL still works). Then
`TEST_DATABASE_URL=postgres://command:command@localhost:5432/command pnpm test` → fails immediately with
"Refusing to reset the database "command"" and **no table in `command` is touched** (the guard runs before any
connection is opened; confirm by reading your code, not by experiment beyond this one command).

### Step 2: `pnpm verify`

In the root `package.json` scripts, change `test` so packages never run their tests at the same time (core and,
after plan 015, mcp share one test database), and add `verify`:

```json
"test": "pnpm -r --workspace-concurrency=1 --if-present test",
"verify": "pnpm typecheck && pnpm test",
```

**Verify**: `pnpm verify` → exit 0, typecheck's four `Done` lines, then the core test summary.

### Step 3: A unit-test setup in `apps/web`

1. `apps/web/package.json`: add devDependency `"vitest": "5.1.0"` (the exact version core pins) and script
   `"test": "vitest run"`. Run `pnpm install` and keep the lockfile change.
2. Create `apps/web/test/stubs/server-only.ts` containing only a comment and `export {};`.
3. Create `apps/web/vitest.config.ts`:

   ```ts
   import path from "node:path";
   import { defineConfig } from "vitest/config";

   const here = import.meta.dirname;

   export default defineConfig({
     resolve: {
       alias: [
         { find: /^@\//, replacement: `${path.resolve(here, "src")}/` },
         // The real package throws outside a React Server bundle. Tests import server modules directly.
         { find: /^server-only$/, replacement: path.resolve(here, "test/stubs/server-only.ts") },
       ],
     },
     test: { environment: "node", include: ["test/**/*.test.ts"] },
   });
   ```

4. Create `apps/web/test/setup.test.ts` with three small real tests: `cn("p-2", "p-4")` from `@/lib/utils`
   returns `"p-4"` (proves the `@` alias); `setConfigStatus({ state: "missing", searched: ["a"] })` then
   `configStatus()` from `@/lib/config-status` returns the same object; `await import("server-only")` resolves
   (proves the stub).
5. `apps/web/tsconfig.json`: add `"scripts/**/*.ts"` and `"test/**/*.ts"` to `include`. Leave everything else.

**Verify**: `pnpm --filter @command/web test` → 1 file, 3 tests pass. `pnpm typecheck` → exit 0 (now covering
`apps/web/scripts` and `apps/web/test`). `pnpm verify` → exit 0 and shows both the core and the web test runs.
If vitest rejects the alias form, try the object form (`alias: { "@": …, "server-only": … }`) once; if neither
works, STOP.

### Step 4: CI

Create `.github/workflows/ci.yml`: one job `verify` on `ubuntu-latest`, triggered by `push` (branches `main`
and `improve/**`) and `pull_request`. A `postgres:17` service with `POSTGRES_USER: command`,
`POSTGRES_PASSWORD: command`, `POSTGRES_DB: command_test`, port `5432:5432`, and a `pg_isready -U command -d
command_test` health check. These are the public defaults of the test URL, not secrets. Steps, in order:
`actions/checkout@v4`; `pnpm/action-setup@v4` (no version input: it reads `packageManager`);
`actions/setup-node@v4` with `node-version: 24` and `cache: pnpm`; `pnpm install --frozen-lockfile`;
`pnpm typecheck`; `pnpm test`; `pnpm build` with `NEXT_TELEMETRY_DISABLED: "1"`. Add
`concurrency: { group: ci-${{ github.ref }}, cancel-in-progress: true }` and `permissions: { contents: read }`.
The action major versions were not checked against GitHub during planning; do not hunt for newer ones.

**Verify**: the "Parse the workflow file" command prints `verify`. `pnpm build` → exit 0 locally.

### Step 5: Document it

- `docs/deploy.md`, "Local development" block: replace the `pnpm test` line with `pnpm verify` (typecheck and
  all tests) and add two sentences under the block: tests reset the database in `TEST_DATABASE_URL` (default
  `…/command_test`), and the setup refuses any database whose name does not contain `test` as a whole word.
- `CLAUDE.md`, "Commands" block: add `pnpm verify  # typecheck + every package's tests; CI runs this plus build`
  and extend the `pnpm test` comment with `TEST_DATABASE_URL overrides it; must be a *_test database`.

**Verify**: `grep -n "pnpm verify" docs/deploy.md CLAUDE.md` → at least one hit in each.
`grep -n "TEST_DATABASE_URL" docs/deploy.md CLAUDE.md` → at least one hit in each.

## Test plan

- `packages/core/test/setup-guard.test.ts`: the accept and reject lists in step 1. Pure functions, no database.
- `apps/web/test/setup.test.ts`: the three tests in step 3.
- Model the file layout on `packages/core/test/overview.test.ts` (imports from `vitest`, `describe`/`it` named
  as sentences). Neither new file needs `beforeAll`.

## Done criteria

- [ ] `pnpm verify` exits 0 and runs typecheck, core tests (10 files, 69 + your guard tests) and web tests (3)
- [ ] `TEST_DATABASE_URL=postgres://command:command@localhost:5432/command pnpm test` fails with the refusal message
- [ ] `pnpm build` exits 0
- [ ] `.github/workflows/ci.yml` parses and its job runs typecheck, test and build
- [ ] `git diff --name-only improve/integration...HEAD` lists only in-scope files
- [ ] `plans/README.md` row for 001 is `DONE`

## STOP conditions

- `pnpm typecheck` fails after `scripts/**/*.ts` or `test/**/*.ts` is added to the web `tsconfig.json`, and the
  error is in a script or in `src` (not in your new files). Report the errors; do not edit the scripts.
- `pnpm build` fails because of the new `include` entries or the new `test/` folder.
- `pnpm install` wants to change any dependency other than adding `vitest` to `@command/web`.
- Any of the six existing test database names listed in "Current state" would be refused by your guard.
- `pnpm view vitest@5.1.0 version` does not print `5.1.0` (it did during planning).

## Deploy notes

Push `improve/integration` (or `main`) to GitHub once and confirm the first CI run is green; CI could not be
run during execution. No runtime change.

## Maintenance notes

- Plan 015 adds a `test` script to `packages/mcp` that resets the same test database. The
  `--workspace-concurrency=1` in the root `test` script is what keeps it from colliding with core's run.
- Plan 019 adds `pnpm lint` to `verify` and to the workflow.
- Plan 014 makes startup refuse a placeholder `BETTER_AUTH_SECRET`. `pnpm build` in CI sets no secret; if that
  plan makes the build fail, the fix belongs there (validate at server start, not at build).
- Reviewers: check that the guard runs before `createDb`, and that the refusal message contains no URL.
