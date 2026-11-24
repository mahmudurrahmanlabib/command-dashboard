# Plan 019: Lint enforces the architecture rules, in CI

> **Executor instructions**: Read `plans/EXECUTOR.md` first. Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the next step. If anything in "STOP
> conditions" occurs, stop and report; do not improvise. When done, update this plan's row in `plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 4ed936b..HEAD -- package.json .github/workflows/ci.yml apps/web/package.json packages/core/package.json packages/mcp/package.json packages/db/package.json`
> Plan 001 added `verify` to the root `package.json` and created `.github/workflows/ci.yml`; plans 015 and 018
> changed package manifests. That is expected. If the root `package.json` has **no** `verify` script or the
> workflow file is missing, plan 001 has not landed: STOP.

## Status

- **Priority**: P3
- **Effort**: M
- **Risk**: LOW
- **Depends on**: 001, 018
- **Category**: dx
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

The rule that protects tenant isolation, "all authorization and all queries live in `packages/core`", exists
only as a sentence in `CLAUDE.md`. Nothing stops a page or a component from importing the database schema and
querying it directly, and at the planned-at commit three files already do. The repository also carries nine
`eslint-disable` comments with no ESLint behind them, so React hook dependency mistakes go unchecked. After this
plan, `pnpm lint` fails when UI code reaches past core into the database, the hook rules run, and both are part
of `pnpm verify` and CI.

## Current state

- No ESLint, Prettier or Biome config or dependency exists. The root `package.json` has no `devDependencies`.
- Versions confirmed on the npm registry during planning (2026-11-20), with compatible peer ranges
  (`typescript-eslint` 8.73.0 accepts TypeScript `<6.1.0`; this repository pins 6.0.3):
  `eslint` 10.15.0, `@eslint/js` 10.0.1, `typescript-eslint` 8.73.0, `eslint-plugin-react-hooks` 7.1.1,
  `@next/eslint-plugin-next` 16.4.5 (same as the pinned `next`), `globals` 17.14.0.
- **The exact configuration in step 1 was run during planning** from a throwaway folder outside the repository
  against commit `4ed936b`: 150 files, **7 errors and 2 warnings**, namely:

  | Rule | Where (at `4ed936b`) |
  |---|---|
  | architecture rule, 4 errors | `apps/web/src/app/(app)/settings/ai-clients.ts:4` (`schema`); `app/(auth)/consent/page.tsx:4` (`getDb`, `schema`); `app/api/mcp/route.ts:11` (`schema`). The route handlers' `getDb` imports (`api/health`, `api/media/[id]`, `api/search`, `api/mcp`) are allowed |
  | `no-irregular-whitespace`, 1 error | `packages/core/src/logos.ts:32`: a literal byte-order-mark character inside the regex `/^<BOM>/` |
  | `no-regex-spaces`, 2 errors | `packages/core/test/config-health.test.ts:138-139`: two literal spaces at the start of two regexes |
  | `@next/next/no-location-assign-relative-destination`, 2 warnings | `apps/web/src/app/(auth)/login/login-form.tsx:27` and `app/(auth)/two-factor/continue-home.tsx:5`: `window.location.href = "/"` after sign-in |

  The numbers will differ when you run it: plans 003, 008 and 021 change who imports what, and every plan
  before this one adds code.
- The nine existing `eslint-disable` comments all name rules this configuration turns on, so none is reported
  as unused: six `@next/next/no-img-element` (`components/logo.tsx:38`, `components/cmd/provider-logo.tsx:74`,
  `components/logo-editor.tsx:28,214`, `components/organize/bits.tsx:138`,
  `components/catalog/resource-facts.tsx:122`), two `react-hooks/exhaustive-deps`
  (`components/auth/code-input.tsx:38`, `components/organize/assign-dialog.tsx:49`, each with a comment saying
  why), and one `no-control-regex` (`packages/core/src/connectors.ts:59`). Leave them.
- Value imports from `@command/db` elsewhere are legitimate and are not restricted: `apps/web/src/lib/auth.ts`
  and `session.ts` (they build the session and the request context), `apps/web/scripts/*` (CLI and seed),
  `packages/core` (it is the data layer). `packages/mcp/src/index.ts` imports only a type from `@command/db`.
- `CLAUDE.md` states the rule: "All authorization lives in `packages/core`. UI server actions, REST routes and
  MCP tools build a `Principal`, load an `AuthContext`, and call core functions."

## Commands you will need

| Purpose | Command | Expected |
|---|---|---|
| Install after editing `package.json` | `pnpm install` | exit 0, lockfile updated |
| Lint | `pnpm lint` | exit 0 at the end of this plan (script added in step 2) |
| Typecheck | `pnpm typecheck` | exit 0 |
| Everything | `pnpm verify` | exit 0 |
| Confirm a version exists | `pnpm view <package>@<version> version` | prints the version |

## Scope

**In scope**:
- Create `eslint.config.mjs` (repository root)
- `package.json` (root), `apps/web/package.json`, `packages/core/package.json`, `packages/db/package.json`,
  `packages/mcp/package.json` (a `lint` script each; root also gets the devDependencies), `pnpm-lock.yaml`
- `.github/workflows/ci.yml` (one added step)
- The specific lines ESLint reports, fixed by hand as step 3 describes
- `CLAUDE.md` (one line in "Commands"), `plans/README.md` (your status row only)

**Out of scope**:
- A formatter (Prettier, Biome) and any formatting-only change. No `eslint --fix` over the repository.
- Type-aware lint rules (`recommendedTypeChecked`). They are slower and far noisier; not now.
- `apps/web/src/components/ui/**` (stock shadcn components), `packages/db/migrations/**`, and
  `packages/db/src/schema/auth.ts` (generated). They are ignored by the configuration, not edited.
- Moving a query out of a page into core. If a file needs one, it goes on the allow-list with its reason and
  you report it; the move is a separate change.

## Git workflow

- Branch `improve/019-lint-enforces-architecture` from `improve/integration`.
- Commits: the configuration and scripts; the hand fixes; CI and docs. One plain sentence each, e.g.
  `Lint fails when a page or component imports the database schema`.
- Do not push.

## Steps

### Step 1: Dependencies and configuration

Add the six packages from "Current state" to the root `package.json` `devDependencies`, pinned exactly, and run
`pnpm install`. Create `eslint.config.mjs`:

```js
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import nextPlugin from "@next/eslint-plugin-next";
import globals from "globals";

const WHY = "Queries and permission checks live in @command/core (see CLAUDE.md). Call a core function instead.";
const noDb = (importNames) => ["error", { paths: [{ name: "@command/db", importNames, message: WHY, allowTypeImports: true }] }];

export default defineConfig([
  globalIgnores(["**/node_modules/**", "**/.next/**", "**/dist/**", "**/coverage/**", "apps/web/next-env.d.ts",
    "packages/db/migrations/**", "packages/db/src/schema/auth.ts", "apps/web/src/components/ui/**"]),
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: { "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }] },
  },
  {
    files: ["apps/web/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks, "@next/next": nextPlugin },
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    settings: { next: { rootDir: "apps/web" } },
    rules: { "react-hooks/rules-of-hooks": "error", "react-hooks/exhaustive-deps": "error", ...nextPlugin.configs["core-web-vitals"].rules },
  },
  // Pages, server actions and components never touch the database themselves.
  { files: ["apps/web/src/app/**/*.{ts,tsx}", "apps/web/src/components/**/*.{ts,tsx}"],
    rules: { "@typescript-eslint/no-restricted-imports": noDb(["schema", "getDb", "getPool", "createDb"]) } },
  // Route handlers have no layout to take a handle from, so they may call getDb() and pass it to core.
  { files: ["apps/web/src/app/api/**/route.ts"],
    rules: { "@typescript-eslint/no-restricted-imports": noDb(["schema", "getPool", "createDb"]) } },
  // The MCP adapter only passes the handle it is given.
  { files: ["packages/mcp/src/**/*.ts"],
    rules: { "@typescript-eslint/no-restricted-imports": noDb(["schema", "getDb", "getPool", "createDb"]) } },
  // ALLOW-LIST: one entry per file, each with its reason. Empty is the goal.
]);
```

Only the two classic React hook rules are enabled on purpose: version 7 of the plugin's `recommended` set adds
React Compiler rules (for example `set-state-in-effect`) that would flag deliberate code here.

**Verify**: `pnpm exec eslint .` runs to the end and prints a problem list (a non-zero exit is expected at this
point). If it stops with a configuration error instead, read the installed package's README under
`node_modules/<package>/` for its flat-config export and adjust that one import; two failed attempts → STOP.

### Step 2: Scripts

Root `package.json`: `"lint": "eslint . --max-warnings 0"`, and `verify` becomes
`"pnpm lint && pnpm typecheck && pnpm test"`. In each of `apps/web`, `packages/core`, `packages/db` and
`packages/mcp`: `"lint": "eslint . --max-warnings 0"` (ESLint finds the root configuration by walking up; not
verified during planning: if a per-package run does not pick up the root file, remove the per-package scripts
and say so in your report. The root script is the one `verify` and CI use).

**Verify**: `pnpm lint` prints the same list as step 1.

### Step 3: Fix what is reported, by hand

Work through the list. Rules for each kind:

- **Architecture rule.** First check whether the import is still needed (plans 003, 008 and 021 moved most of
  these queries into core). If a file under `app/` or `components/` still needs `schema` or `getDb` and no core
  function exists for what it reads, add an allow-list block at the end of `eslint.config.mjs`:
  `{ files: ["<exact path>"], rules: { "@typescript-eslint/no-restricted-imports": "off" } }` with a one-line
  comment giving the reason, and name the file in your report. Never allow-list a glob. More than three
  allow-listed files → STOP. `app/api/health/route.ts` using `getDb` for its `select 1` probe is fine as is.
- **`packages/core/src/logos.ts`, the byte-order mark.** Replace the literal invisible character in the regex
  with the escape `﻿`. Behavior must not change; `packages/core/test/logos.test.ts` (and plan 009's
  `logo-validation.test.ts`, if present) must still pass.
- **`no-regex-spaces` in a test.** Write the two spaces as ` {2}`.
- **`window.location.href` after sign-in** (two files). These are deliberate full-page loads: the browser must
  re-request with the new session cookie, and one of them resumes an OAuth request at an API URL. Keep the code
  and add `// eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full reload so the new session applies`.
- **Unused variable or import.** Delete it. If the variable documents a destructured field on purpose, prefix
  it with `_`.
- **`react-hooks/exhaustive-deps`.** Add the missing dependency only when it is obviously stable or obviously
  intended. If adding it could change when the effect runs, leave the code, add a disable comment that says why
  (as the two existing ones do), and list it in your report.
- **Anything else**: fix it if the fix is one line and cannot change behavior; otherwise see the budget below.

**Budget.** If, after the architecture rule is settled, more than about 40 problems remain, do not rewrite
code. Find the single rule producing the most reports, set it to `"warn"` in the configuration, change the
scripts to `--max-warnings <the remaining count>` so new ones still fail, and report the rule and the count.

**Verify**: `pnpm lint` → exit 0. `pnpm typecheck` → exit 0. `pnpm test` → all pass.

### Step 4: Prove the rule bites

Temporarily add `import { schema } from "@command/db";` plus a use of it to any file under
`apps/web/src/components/`, run `pnpm lint`, confirm it fails with the message from `WHY`, then remove the
edit. Do the same with `import type { Database } from "@command/db";` and confirm lint passes (types are
allowed). Do not commit either edit.

**Verify**: `git status --short` shows no leftover change from this step; `pnpm lint` → exit 0.

### Step 5: CI and docs

- `.github/workflows/ci.yml`: add a `pnpm lint` step directly after the install step.
- `CLAUDE.md`, "Commands": add `pnpm lint  # ESLint, including the rule that keeps queries in @command/core`.

**Verify**: the workflow still parses
(`cd packages/core && node --input-type=module -e "import {parse} from 'yaml'; import {readFileSync} from 'node:fs'; console.log(JSON.stringify(parse(readFileSync('../../.github/workflows/ci.yml','utf8')).jobs).includes('pnpm lint'))"`
→ `true`). `pnpm verify` → exit 0.

## Test plan

Lint is the test. Step 4 is its proof: one forbidden import fails, one type-only import passes. No test file.

## Done criteria

- [ ] `pnpm lint` exits 0 with `--max-warnings 0` (or the documented budget fallback, reported)
- [ ] `pnpm verify` exits 0 and runs lint first
- [ ] The allow-list in `eslint.config.mjs` has at most three exact file paths, each with a reason
- [ ] `git diff --stat improve/integration...HEAD` shows no file changed only for formatting
- [ ] `.github/workflows/ci.yml` runs `pnpm lint`
- [ ] `plans/README.md` row for 019 is `DONE`

## STOP conditions

- More than three files under `app/` or `components/` genuinely need `schema` or `getDb`. The rule or the
  codebase is not where this plan assumes; report the files.
- A reported hook-dependency problem can only be fixed by changing when an effect runs in the dashboard editor
  (`components/dashboard/canvas.tsx`) or the sign-in forms. Leave it, disable with a reason, and report.
- One of the six pinned versions is gone from the registry, or `pnpm install` reports an unmet peer dependency
  between them and TypeScript 6.0.3.
- Lint reports problems in a generated or stock file that the ignore list was meant to cover and adding the
  path to `globalIgnores` does not silence it.
- Fixing the reported problems would touch more than about 25 files.

## Merge note

This plan merges **last in wave 4**. It edits small lines in many files, so rebase it onto
`improve/integration` after 017, 020, 021 and 023 are merged, then run `pnpm lint` again and fix what those
plans introduced, by the same rules.

## Deploy notes

None. After merging, `pnpm verify` and CI fail on a lint error, so open branches may need a `pnpm lint` pass.

## Maintenance notes

- The allow-list is debt with names on it. Each entry should disappear when its query moves into core.
- `apps/web/src/lib/` is deliberately unrestricted: `auth.ts`, `session.ts` and `config.ts` are the seam where
  the web app obtains a database handle. A new file there that runs domain queries defeats the rule; reviewers
  should ask for a core function instead.
- A natural next rule is forbidding `drizzle-orm` imports under `app/` and `components/` (only
  `app/api/health/route.ts` needs `sql`). Not added now, to keep the first pass small.
- When Next or TypeScript is upgraded, upgrade `@next/eslint-plugin-next` with it and check
  `typescript-eslint`'s supported TypeScript range first.
