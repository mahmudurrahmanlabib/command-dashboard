# Plan 002: `command.yaml` never ends up inside the Docker image

> **Executor instructions**: Read `plans/EXECUTOR.md` first, then follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the next step. If anything in the
> "STOP conditions" section occurs, stop and report; do not improvise. When done, update the status row for this
> plan in `plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 4ed936b..HEAD -- .dockerignore Dockerfile apps/web/next.config.ts apps/web/src/lib/config.ts package.json`
> If any of these changed since this plan was written, compare the "Current state" excerpts against the live code
> before proceeding (match by content, not line number). A real mismatch is a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: security
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

`command.yaml` is the operator's private file: usernames, password hashes, sometimes plain passwords, and the
names of the environment variables that hold provider credentials. It is git-ignored for that reason. But the
Docker build copies the whole folder into the build stage, and Next.js's file tracing then copies `command.yaml`
into the standalone output, which the final image ships as `/app/command.yaml`. Anyone who can pull the image
gets the file and can attack the password hashes offline. A stale baked-in copy can also be applied at startup
when `COMMAND_CONFIG` is not set, quietly restoring people the operator removed. After this plan the file cannot
enter the image, and a check fails the build if it ever does again.

## Current state

- `.dockerignore` (9 lines) excludes `.env` files but not `command.yaml`:

  ```
  **/node_modules
  **/.next
  .git
  .env
  .env.*
  !.env.example
  apps/web/.env.local
  docs
  coverage
  ```

- `Dockerfile:14-16` copies the build context, and `Dockerfile:27` ships the standalone output:

  ```dockerfile
  FROM deps AS build
  COPY . .
  RUN pnpm --filter @command/web build
  ...
  COPY --from=build --chown=command:command /app/apps/web/.next/standalone ./
  ```

- `apps/web/src/lib/config.ts:13-17` is why the tracer finds the file. The first line carries an ignore comment;
  the two fallback paths do not, so the bundler resolves them at build time and records the file as a dependency:

  ```ts
  function candidates(): string[] {
    if (process.env.COMMAND_CONFIG) return [path.resolve(/*turbopackIgnore: true*/ process.env.COMMAND_CONFIG)];
    // `pnpm dev` runs inside apps/web; Docker and `pnpm start` run from the repository or /app.
    return [path.resolve(process.cwd(), "command.yaml"), path.resolve(process.cwd(), "../../command.yaml")];
  }
  ```

  `apps/web/src/instrumentation.ts` imports this module at server start, so the trace lands in the
  instrumentation trace file.

- Evidence from the build already on this machine (the main folder, not your worktree): the file
  `apps/web/.next/server/instrumentation.js.nft.json` lists `"../../../../command.yaml"`, and
  `apps/web/.next/standalone/` contains `apps`, `node_modules` and `command.yaml`.

- `apps/web/next.config.ts` sets `output: "standalone"` and `outputFileTracingRoot` to the repository root. It has
  no tracing excludes. The option exists in the installed Next 16.4.5
  (`node_modules/next/dist/server/config-shared.d.ts`: `outputFileTracingExcludes?: Record<string, string[]>`).
  Its documentation (`node_modules/next/dist/docs/01-app/03-api-reference/05-config/01-next-config-js/output.md`)
  says: keys are **route globs**, `'/*'` targets all routes, and values are **glob patterns resolved from the
  Next.js project root** (the folder with `next.config.ts`, here `apps/web`), not the monorepo root.
  **Not verified during planning:** whether the excludes also apply to the instrumentation trace, which is not a
  route. That is why this plan has two fixes and one check.

- The root `package.json` has no `scripts/` folder beside it and these scripts: `dev`, `build`, `start`,
  `typecheck`, `test`, `db:*`, `auth:generate`, `command`.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Typecheck | `pnpm typecheck` | exit 0 |
| Core tests | `pnpm test` | all pass (this plan adds none) |
| Production build | `pnpm build` | exit 0. Not re-run during planning. Needs no database and no `.env` |
| The new check | `pnpm check:image` | exit 0, prints one line saying the output is clean |

If `pnpm build` fails for a reason unrelated to this plan (before you change anything), stop and report: this
plan cannot be verified without a build.

## Scope

**In scope** (the only files you should modify):
- `.dockerignore`
- `apps/web/next.config.ts`
- `apps/web/src/lib/config.ts` (only to add ignore comments, step 3; no behavior change)
- `scripts/check-standalone.mjs` (create; the `scripts/` folder at the repository root is new)
- `package.json` (root: add one script)
- `docs/deploy.md` (one sentence, step 6)

**Out of scope** (do NOT touch):
- The lookup order in `apps/web/src/lib/config.ts`. Docker Compose sets `COMMAND_CONFIG=/config/command.yaml`,
  and a local `pnpm start` relies on the fallback to find `./command.yaml`. Changing the order or removing the
  fallback would break one of them. Once the file cannot enter the image, the fallback finds nothing there.
- `Dockerfile`. `COPY . .` is fine once `.dockerignore` excludes the file.
- `docker-compose.yml`, `.gitignore`, `.github/` (plan 001 owns CI; see Maintenance notes).

## Git workflow

- Branch: `improve/002-command-yaml-out-of-docker-image`, from `improve/integration`.
- One commit is enough. Message style, one plain sentence, for example:
  `command.yaml can no longer be copied into the Docker image`
- Do not push or open a pull request.

## Steps

### Step 1: Reproduce the leak in your worktree

Your worktree has no `command.yaml`. Create a harmless one from the committed example (it is git-ignored and holds
no secrets), then build:

```bash
cp command.example.yaml command.yaml
pnpm build
ls apps/web/.next/standalone
grep -c 'command.yaml' apps/web/.next/server/instrumentation.js.nft.json
```

**Verify**: the listing includes `command.yaml` and the grep prints `1` or more. If neither is true, the leak
does not reproduce in your environment: stop and report what you saw.

### Step 2: Write the check

Create `scripts/check-standalone.mjs`: a plain Node script, no dependencies, that exits 1 with a clear message
when the build output could leak the config, and exits 0 otherwise. It must:

1. Fail with "run `pnpm build` first" if `apps/web/.next/standalone` does not exist.
2. Walk `apps/web/.next/standalone` recursively, skipping `node_modules` folders, and collect every file named
   `command.yaml`, or matching `command.*.yaml` other than `command.example.yaml` and `command.demo.yaml`.
3. Read every `*.nft.json` under `apps/web/.next/server` (recursively), parse it, and collect every entry in its
   `files` array whose last path segment matches the same rule.
4. Print each offending path, then `command.yaml must never be part of the build output (plan 002)`, and exit 1.
   When nothing is found print `Build output is clean: no command.yaml.` and exit 0.

Resolve paths from the script's own location (`import.meta.dirname`), not from the current directory. Add to
the root `package.json` scripts: `"check:image": "node scripts/check-standalone.mjs"`.

**Verify**: `pnpm check:image` → exit 1, and the output names both the standalone file and the trace entry.

### Step 3: Keep the file out of the trace

In `apps/web/next.config.ts`, add to `nextConfig`:

```ts
// command.yaml holds password hashes. It must never be traced into the standalone output (see scripts/check-standalone.mjs).
outputFileTracingExcludes: { "/*": ["../../command.yaml", "../../command.*.yaml", "./command.yaml"] },
```

Rebuild (`rm -rf apps/web/.next && pnpm build`) and run `pnpm check:image`.

If the check still fails because the instrumentation trace names the file, apply the second fix as well: in
`apps/web/src/lib/config.ts`, give the two fallback paths the same ignore comment the first line already uses,
so the bundler stops resolving them at build time. Only the comments change:

```ts
return [
  path.resolve(/*turbopackIgnore: true*/ process.cwd(), "command.yaml"),
  path.resolve(/*turbopackIgnore: true*/ process.cwd(), "../../command.yaml"),
];
```

Rebuild and run the check again. Keep both fixes if both were needed; keep the config excludes either way.

**Verify**: `pnpm check:image` → exit 0, `Build output is clean: no command.yaml.` and
`ls apps/web/.next/standalone` no longer lists `command.yaml`.

### Step 4: Keep the file out of the build context

Add to `.dockerignore` (after the `.env` lines):

```
# Instance configuration: users, password hashes. Mounted at runtime, never built in.
command.yaml
command.*.yaml
!command.example.yaml
!command.demo.yaml
plans
```

`plans` is excluded because the image does not need it.

**Verify**: `grep -n 'command.yaml' .dockerignore` shows the new lines. Optional, only if Docker is running and you
have several minutes: `docker build -t command:check . && docker run --rm --entrypoint sh command:check -c 'ls /app'`
→ no `command.yaml` in the listing. Not verified during planning; if Docker is unavailable, skip it and say so
in your report.

### Step 5: Confirm the app still finds its config in development

The fallback must still work when the file exists at runtime.

**Verify**: `pnpm typecheck` → exit 0. Then `pnpm command check` (from `CLAUDE.md`; not run during planning) →
it reports on `command.yaml`. The example file you copied in step 1 may fail validation on its `${ENV}`
references: an error that names a missing environment variable still proves the file was found. "No command.yaml
found" is a failure. If the command cannot start at all for an unrelated reason, say so in your report and rely
on `pnpm typecheck` plus the unchanged path list.

### Step 6: Say it in the deploy guide, and clean up

In `docs/deploy.md`, under "## command.yaml", add one bullet:
`- **Never in the image:** command.yaml is mounted at runtime. The build excludes it, and pnpm check:image fails if a build output contains it.`

Delete the dummy file: `rm command.yaml`.

**Verify**: `git status --short` lists only the in-scope files.

## Test plan

No unit tests. The check script is the test: it failed in step 2 on the unfixed build and passes in step 3 on the
fixed one. Record both outputs in your report.

## Done criteria

- [ ] `pnpm check:image` exits 0 after a build made **with a `command.yaml` present in the worktree root**
- [ ] The same check exited 1 before the fix (output quoted in the report)
- [ ] `grep -c '^command.yaml$' .dockerignore` prints `1`
- [ ] `grep -c 'outputFileTracingExcludes' apps/web/next.config.ts` prints `1`
- [ ] `pnpm typecheck` exits 0; `pnpm test` still passes with the baseline counts
- [ ] No `command.yaml` is left in the worktree; `git status` shows only in-scope files
- [ ] `plans/README.md` status row updated

## STOP conditions

- Step 1 does not reproduce the leak (the build no longer traces the file): report it; the plan may be obsolete.
- After both fixes in step 3 the check still finds `command.yaml` in the standalone output or a trace file.
  Do not add a post-build delete step or edit the Dockerfile to remove the file: report the trace file that still
  names it.
- Fixing the trace seems to require changing which paths `candidates()` returns or their order.
- `pnpm build` fails before you have changed anything.

## Merge note

`plans/README.md` shows no other plan editing these files in wave 1. Plan 001 creates the CI workflow; whichever
of 001 and 002 merges second adds one CI step after the build: `pnpm build && pnpm check:image`. If
`.github/workflows/ci.yml` does not exist on your branch, leave it and write this in your report.

## Deploy notes

- Rebuild the image after this lands. Images built before it may contain `command.yaml`.
- If an earlier image was ever pushed to a registry or shared, treat every password hash and provider credential
  named in the file used for that build as exposed: rotate them (README "Operator actions").

## Maintenance notes

- Any new code that reads a file by a path computed from `process.cwd()` can be traced into the image the same
  way. `pnpm check:image` only knows about `command.yaml`; extend its name rule if another private file appears.
- If the config lookup order in `apps/web/src/lib/config.ts` is ever changed, re-run the check with a
  `command.yaml` present in the worktree.
- A reviewer should confirm the excludes are globs relative to `apps/web`, and that the two committed example
  files are still copied into the build context (the `!` lines in `.dockerignore`).
