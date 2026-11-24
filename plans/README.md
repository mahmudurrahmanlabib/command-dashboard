# Command implementation plans

Written on 2026-11-20 against commit `4ed936b` (branch `main`). They come from a review of the whole repository:
correctness, security, performance, tests, tooling, docs, and what to build next. Each plan is a complete brief
for a coding agent that has seen none of that review. Executors: read `plans/EXECUTOR.md`, then your plan.

**What the review found, in one paragraph.** The architecture is sound: tenant isolation in core reads,
human-only approval, cross-organization reference checks and credential encryption all held up. Two security gaps
need closing before any real deployment: a person removed from `command.yaml` keeps access through their AI
client, and `command.yaml` gets baked into the Docker image. Around those sit a handful of real bugs in change
sets and the dashboard editor, lists that silently cut off, no CI or linter, and pages that do far more database
work than they need. The largest gap is the product's own promise: there is a connector contract and a sync
engine, but no connector, no scheduler and no "Sync now", so everything on screen comes from the demo seed.

## How to run this with Claude Opus 5.5

**All 27 plans as one goal:** start a session in this repository (`claude --model claude-opus-5-5`) and paste
`plans/GOAL.md`.

**One plan at a time:** one session, one worktree, one branch.

```bash
cd ~/Documents/Dashboard
git checkout -b improve/integration            # once, from main (4ed936b)
git add plans && git commit -m "Implementation plans: 27 briefs from the repository review"

git worktree add -b improve/NNN-<slug> ../Dashboard-NNN improve/integration
cd ../Dashboard-NNN && pnpm install --frozen-lockfile && claude --model claude-opus-5-5
```

First message to that session (replace NNN and the file name):

```text
You are implementing one plan in this repository. Read plans/EXECUTOR.md in full, then
plans/NNN-<slug>.md in full, before touching anything. Then do exactly what the plan says:
run its drift check first, follow its steps in order, and run each step's verification before
the next. Stay inside the plan's "In scope" files. If a STOP condition occurs, stop and tell
me what you found instead of working around it. Never deploy, push, or open a pull request.
When every done criterion holds, update the plan's row in plans/README.md, commit on this
branch, and report: files changed, test counts, decisions you made that the plan did not
specify, and the plan's deploy notes.
```

### Waves

A plan starts only after every plan it depends on is merged. Plans inside a wave can run in parallel, one session
each (give each its own test database: see EXECUTOR.md). Merge a wave into `improve/integration` before starting
the next: for each finished branch, in the order given below, `git merge --no-ff improve/NNN-<slug>`, then run
`pnpm typecheck && pnpm test` on the merged branch.

| Wave | Plans | What it achieves |
|---|---|---|
| 1 | 001 002 003 005 006 007 008 009 | One command and CI prove the repo works; the security gaps close; change sets and the editor stop losing work; the consent page cannot be spoofed; tests pin the sync engine before anything builds on it |
| 2 | 004 010 012 015 | Honest errors and redirects in the UI; the sign-in surface is an allow-list; lists and counts are complete; the MCP layer has tests |
| 3 | 011 013 014 016 022 | Rules run with the caller's authority; renames and odd names stop failing; startup refuses a placeholder secret; pages load fast; the AI can read health |
| 4 | 017 018 020 027 | A broken stored layout is never shown as empty; dead code and stale docs go; the first undo gaps close; previews stop naming what the proposer cannot see |
| 5 | 021 023 | An AI client can be disconnected and a dashboard version restored; connections actually sync |
| 6 | 019 024 025 026 | Lint enforces the architecture rules; the first real connector; the designs for Docker and for uptime checking |

**Safe to deploy** needs only 001, 002, 003, 005 and 006. **Connections that really sync** additionally need
004, 007, 008, 009, 011, 012, 020, 023 and 024 (023's dependencies pull the others in).

### Merge order inside a wave

Where two plans in one wave edit different parts of the same file, merge in this order and keep both changes.
A conflict in `pnpm-lock.yaml` is resolved by taking either side and running `pnpm install`.

- Wave 1: **001 before 002** (both edit the root `package.json` and `docs/deploy.md`; 002 then adds its build
  check to the CI file 001 created). **007 before 008** (both edit `packages/core/src/overview.ts`: 007 the host
  redaction, 008 the client names). The rest in number order.
- Wave 2: number order. 012 edits `canvas.tsx` after 006 and `apply.ts` after 005; both are already merged.
- Wave 3: **011, 013, 014, 016, 022.** 013 and 016 edit different functions of `dashboards.ts`; 016 and 022
  different functions of `health.ts`; 013 and 022 different parts of `catalog.ts`.
- Wave 4: **017, 020, 027, then 018 last.** 017 and 027 edit different parts of `changesets/validate.ts`; 017 and
  020 each add to `apps/web/src/app/actions.ts`; 018 deletes files and rewrites copy other plans may have touched.
- Wave 5: **021 before 023** (both add actions to `apps/web/src/app/actions.ts`).
- Wave 6: **024, 025, 026, then 019 last**, so lint sees the final code. 025 does not register its connector and
  does not touch the runtime module.

### Hand-offs between plans

A later plan sometimes changes behavior that an earlier plan's test pins. That is expected; update the earlier
test to the new intended behavior, and only that test.

- **009 → 006:** 009 asserts a widget may name its section by a unique title in any letter case. 006 keeps that.
- **009 → 017:** 009 pins "a stored layout with one invalid widget reads as empty". 017 changes it to "the valid
  widgets are kept"; update that one test.
- **015 → 022:** 015 asserts the exact list of eight MCP tools. 022 adds a ninth; extend the list.
- **018 → 023:** 018 writes interim copy saying sync is not available yet. 023 replaces it.
- **003 → 021:** 021 builds on `loadPrincipal` and `revokeAiAccess` in `packages/core/src/principal.ts`.
- **001 → 004, 010, 014, 015:** their web unit tests use the `apps/web` test setup 001 adds.
- **After 001** `pnpm verify` exists and `pnpm test` also runs the web tests; **after 015** it runs the MCP tests;
  **after 019** `pnpm verify` runs lint first. Counts in EXECUTOR.md are the baseline, not the final numbers.

### Review before each merge

Re-run the plan's done criteria; read the diff for anything outside the plan's scope; for security plans confirm
the new tests fail on the parent commit and pass on the branch. `/code-review` on the branch is a good second pass.

## Execution order and status

| Plan | Title | Priority | Effort | Depends on | Status |
|------|-------|----------|--------|------------|--------|
| 001 | One command and CI prove the whole repository works, and tests cannot wipe a real database | P1 | M | — | TODO |
| 002 | `command.yaml` never ends up inside the Docker image | P1 | S | — | TODO |
| 003 | A person disabled or removed in `command.yaml` loses their AI client's access at once | P1 | M | — | TODO |
| 004 | Server actions report real errors and let sign-in redirects through | P1 | S | 001 | TODO |
| 005 | Change sets apply, reject and retry correctly under every ordering | P1 | M | — | TODO |
| 006 | Widgets added to a new dashboard section stay in that section | P1 | S | — | TODO |
| 007 | A connection's host and name are shown only to people who may see the connection | P1 | S | — | TODO |
| 008 | The consent page shows who is really asking and where the grant goes | P1 | S–M | — (its one web test is skipped until 001 is merged) | TODO |
| 009 | Tests pin the sync engine, rules, validators and dashboard isolation, in any file order | P1 | M | — | TODO |
| 010 | Only the sign-in endpoints Command uses are reachable | P2 | M | 001 | TODO |
| 011 | "Run rules" is authorized in core and runs only over the caller's connections | P2 | S | 004, 005 | TODO |
| 012 | Lists and counts are complete, and change-set visibility is decided in SQL | P2 | M | 005, 007, 008 | TODO |
| 013 | Renaming a person, odd product names and oversized input no longer fail or slip through | P2 | M | 003, 005, 012 | TODO |
| 014 | Startup refuses a placeholder secret, and sign-in limits count the real client | P2 | S–M | 001, 010 | TODO |
| 015 | The MCP tools and the web route handlers have automated tests | P2 | M | 001, 003 | TODO |
| 016 | Every page answers at once and does a fraction of the database work | P2 | M | 012 | TODO |
| 017 | A stored layout that fails validation is shown degraded, never as an empty dashboard | P2 | M | 005, 006, 013, 016 | TODO |
| 018 | Unused dependencies, dead components, stale docs and misleading copy are gone | P3 | M | 004, 012, 016 | TODO |
| 019 | Lint enforces the architecture rules, in CI | P3 | M | 001, 018 | TODO |
| 020 | A rule can be paused or removed, and a resource can go back to Unassigned | P2 | M | 011, 012 | TODO |
| 021 | An AI client can be disconnected, and an earlier dashboard version restored | P2 | M | 003, 017 | TODO |
| 022 | The AI can read health: expiry, uptime, issues and hosting over MCP | P2 | M | 015 | TODO |
| 023 | Connections really sync: a connector registry, a scheduler, and "Sync now" | P1 | L | 009, 011, 020 | TODO |
| 024 | The Cloudflare connector discovers zones and domains | P1 | M–L | 023 | TODO |
| 025 | (Design and prototype) The Docker connector | P2 | M | 023 | TODO |
| 026 | (Design and prototype) Command's own uptime checker, retention and expiry alerts | P2 | M | 023 | TODO |
| 027 | A proposal's preview never names an organization or connection the proposer cannot see | P3 | S | 013 | TODO |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (one-line reason) | REJECTED (one-line reason)

## Dependency notes

- **001 first.** It adds `pnpm verify`, CI, the test-database guard, and a unit-test setup in `apps/web` that
  plans 004, 010, 014 and 015 put their tests in.
- **003 before 013, 015 and 021.** 003 creates the one place a request's principal is built and the helper that
  ends a person's AI access; 013 edits the same part of `config.ts`; 021 reuses the helper for "disconnect".
- **005 before 011, 012, 013 and 017.** They all edit `changesets/` or `rules.ts` after 005's fixes.
- **009 before 023.** The connector runtime feeds `syncConnection`; its edge cases (an empty discovery marks
  everything missing) must be pinned by tests first.
- **012 before 016.** 016 speeds up the queries 012 makes correct.
- **013 and 016 before 017, 017 before 021.** Same functions in `dashboards.ts`, earlier plan first.
- **018 before 019.** Lint should not have to fix files 018 deletes. 019 runs last of all.
- **013 before 027.** 013 narrows the product-name check in the file 027 finishes.
- **023 before 024, 025, 026.** They register into, or schedule on, the runtime 023 builds.

Migrations: at baseline the last migration is `0002`. Only **plan 023** changes the schema (one new column,
`connection.last_sync_attempt_at`); it runs `pnpm db:generate`, which numbers the migration itself. Plan 026
proposes tables in its design document and adds no migration.

## Decisions

Defaults are written into the plans so nothing waits. The owner can overrule any of them before its plan runs.

| # | Question | Affects | Default in the plans |
|---|---|---|---|
| D1 | License: Apache-2.0 or AGPL-3.0 | public release only | **Undecided.** No plan adds a LICENSE file. The repository is not open source until one exists |
| D2 | Which AI clients get their brand logo on the consent page and in the review screens | 008 | Only clients registered by a metadata URL on an allow-list of hosts (`claude.ai`, `chatgpt.com`, `openai.com`). Self-registered clients show a neutral icon and the word "unverified". **This includes Claude Code and other local clients**, which register themselves: the owner will see "unverified" on their own client's proposals |
| D3 | Where the sync scheduler runs | 023 | In the web process, started from `instrumentation.ts`. A connection is claimed by an atomic update of `last_sync_attempt_at`, so two replicas never run it twice and a failing connection is not retried every tick. No Redis, no worker container (ADR-0001) |
| D4 | How the Docker connector reaches a host | 025 | The design compares a read-only socket proxy with TCP + TLS and recommends one; the owner decides at review |
| D5 | How expiry and downtime alerts are delivered | 026 | The design proposes an outgoing webhook first (no SMTP, in line with ADR-0007); the owner decides at review |
| D8 | Does "Sync now" wait for the sync | 023 | Yes: it runs inside the server action, up to the sync timeout, and the page then shows the result. Change to a background start if real syncs prove slow |
| D9 | Who may send a resource back to Unassigned | 020 | Someone who can organize in the resource's organization **and** manages its source connection (otherwise they could no longer see it). An editor who manages no connection cannot |
| D10 | AI clients that already hold `resource:read` gain health data | 022 | Yes, without re-consent; the consent wording for that scope becomes "…and their health" |
| D11 | The demo Cloudflare connection once a real connector exists | 024 | Set to `enabled: false` in `command.demo.yaml`, so the demo does not show "Sync failing" for a connection with no token |
| D12 | One icon per resource type everywhere | 018 | Yes: five icons on the Unassigned and Review screens change to match the rest of the app. Check against the design canvas before merging 018 |
| D6 | May an organization admin approve a teammate's AI proposal | not planned | **Not planned until decided** (PRD open decision 8, ADR-0005). Recommendation: yes, for reviewers who hold `changeset:review` in every organization the change set touches; auto-approve stays off |
| D7 | An MCP-only public exposure mode | not planned | **Not planned until decided** (ADR-0004 open item, threat T15). Recommendation: a Host-based allow-list in a Next proxy file that leaves only `/api/mcp`, `/api/auth`, `/.well-known`, `/login`, `/two-factor` and `/consent` public |

## Operator actions (no code)

| When | Action |
|---|---|
| now | If a Docker image of Command was ever built from a folder holding a real `command.yaml` and pushed or shared anywhere, treat every password hash and provider credential in that file as exposed and rotate them. Plan 002 stops it happening again |
| now | Check that `BETTER_AUTH_SECRET` in every real deployment is a random value, not the text from `.env.example`. If it was the placeholder, replace it and have people re-enroll two-factor. Plan 014 makes startup refuse the placeholder |
| after plan 003 | Nothing to do. From then on, disabling a person in `command.yaml` and restarting also ends their AI clients' access |
| after plans 003, 008, 010, 014 | Run the MCP end-to-end script once against a demo instance (`pnpm --filter @command/mcp e2e`, see `docs/deploy.md`) and connect one real AI client. These plans change sign-in, consent and the OAuth surface |
| after plan 010 | Mandatory before merging it: run the end-to-end script and connect one real AI client. If the client cannot connect, the six blocked OAuth endpoints listed in the plan are the first suspects |
| after plan 014 | Set the trusted-proxy setting the plan documents for your deployment (direct, reverse proxy, or tunnel) |
| after plan 018 | Look at the Unassigned and Review screens: five resource-type icons changed (decision D12) |
| after plan 024 | Create a read-only Cloudflare API token, add the connection to `command.yaml`, restart, press "Sync now" |
| before a public release | Decide D1 and add the LICENSE file; run the security review the threat model calls for |

## Findings considered and rejected or deferred

- **Splitting `catalog-views.ts` (913 lines) and `organize.ts` (875)**: each is one screen's read model. Splitting
  by size buys little. Plans extract the helpers they duplicate instead.
- **Removing the `workspace` table**: ADR-0002 keeps it for a later workspace UI.
- **Tuning the PostgreSQL pool** (`max: 10`): a page peaks at about eight concurrent queries; fine at this scale.
- **Loading react-grid-layout on demand**: route-level code splitting already keeps it off other pages.
- **Replacing the SVG blocklist in `logos.ts` with a parser**: the sandboxing CSP on `/api/media` and
  `<img>`-only rendering neutralize what the pattern misses. Plan 009 adds tests that pin both. Revisit if logo
  bytes are ever served another way.
- **Narrowing CSP `form-action` and `img-src`**: correct in principle, but browsers apply `form-action` to the
  OAuth redirect chain. Do it by hand together with the end-to-end script, not in an unattended plan.
- **Upgrading Better Auth 1.7.17 → 1.7.27**: worth doing, but it needs the changelogs read and the end-to-end
  script run. Do it by hand after plan 010 lands, whose tests list every endpoint the app relies on.
- **Structured logging with request ids**: plan 004 adds an error id to the one shared action wrapper. A full
  logger is deferred until the scheduler in plan 023 creates background failures worth correlating.
- **A REST API over core** (ADR-0001 says it is a thin layer): no consumer exists yet. Not planned.
- **`'unsafe-inline'` in `script-src`, no Row Level Security, audit-log retention**: acknowledged in the threat
  model; unchanged.
- **Per-row writes in sync and rule runs, and the unused full-text index in search**: fine at thousands of rows.
  Re-measure when a connector reports more than about five thousand resources.
- **"Today" counts use the server's midnight, not the viewer's**: real, small, and needs a time-zone setting the
  product does not have yet.

## Not audited

Accessibility and client-side state in the UI components beyond targeted reads; migrations against the schema
line by line; the demo seed; query plans on real data volumes (no `EXPLAIN` was run); Better Auth internals
beyond the grant, rate-limit and organization endpoints named in plans 003, 010 and 014; the production build
(last run 2026-11-17, not re-run).

## Files each plan owns

Each plan's own "In scope" list is authoritative; this table exists to show overlaps.

| Plan | Main files |
|---|---|
| 001 | root `package.json`, `.github/workflows/ci.yml`, `packages/core/test/setup.ts` and a new `setup-guard.test.ts`, `apps/web/package.json`, `apps/web/tsconfig.json`, `apps/web/vitest.config.ts`, `pnpm-lock.yaml`, `docs/deploy.md`, `CLAUDE.md` |
| 002 | `.dockerignore`, `apps/web/next.config.ts`, `apps/web/src/lib/config.ts` (comments only), `scripts/check-standalone.mjs`, root `package.json`, `docs/deploy.md`, the CI file |
| 003 | new `packages/core/src/principal.ts`, `config.ts` (password, disabled and removed branches), `apps/web/src/lib/session.ts`, the `api/mcp`, `api/media`, `api/search` routes, `docs/security/threat-model.md` |
| 004 | new `apps/web/src/lib/action.ts`, the three `actions.ts` files |
| 005 | `changesets/validate.ts` (`update_dashboard`), `changesets/apply.ts` (propose, reject, apply), `rules.ts` (assignment loop) |
| 006 | `components/dashboard/canvas.tsx`, `packages/core/src/layout.ts`, `dashboards.ts` (`buildTemplateLayout`) |
| 007 | `catalog-views.ts` (connection detail), `admin.ts` (host redaction), `overview.ts` (`redactHost`), `p/[productId]/page.tsx` (one line), two expectations in `admin.test.ts` |
| 008 | `(auth)/consent/page.tsx`, `overview.ts` (client names), `components/cmd/provider-logo.tsx`, `settings/ai-clients.ts` |
| 009 | new test files in `packages/core/test/`, two assertions in `core.test.ts` |
| 010 | `apps/web/src/lib/auth.ts` (the `before` hook), new `auth-endpoints.ts`, `docs/security/threat-model.md` |
| 011 | `rules.ts` (new authorized entry point), `apps/web/src/app/actions.ts` (`runRulesAction`) |
| 012 | `changesets/apply.ts` (`listChangeSets`, `getChangeSet`), `organize.ts`, `catalog-views.ts`, `admin.ts`, `home.ts`, the organization, dashboard and inbox pages, `canvas.tsx` (widget picker), `widgets.tsx` (prop types), `inbox-board.tsx` |
| 013 | `config.ts` (user matching), `catalog.ts` (`createProduct`), `util.ts`, `dashboards.ts` (`createDashboard`, title in `saveDashboardLayout`), `changesets/validate.ts` (`create_product`), `changesets/apply.ts` (product slug, rejection note) |
| 014 | `apps/web/src/lib/env.ts`, `auth.ts` (rate limit), `instrumentation.ts` (startup check), `.env.example`, `docker-compose.yml` (comments only), `docs/deploy.md` |
| 015 | `packages/mcp` test setup and tests, `packages/mcp/package.json`, new route tests in `apps/web`, `pnpm-lock.yaml` |
| 016 | new `(app)/loading.tsx`, `shell-data.ts`, `top-bar.tsx`, `today-strip.tsx`, `health.ts`, `dashboards.ts` (`getDashboard`), `home.ts` (`listDashboardSummaries`), the Home, organization and dashboard pages |
| 017 | `layout.ts` (new `readStoredLayout`), `dashboards.ts`, `canvas.tsx`, `changesets/validate.ts` (diff), `apps/web/src/app/actions.ts` (`saveLayoutAction`), the dashboard page |
| 018 | `apps/web/package.json`, dead components, new `components/cmd/resource-type.tsx` and about fifteen importers, `orgs.ts` and `catalog.ts` (two unused exports), `README.md`, `docs/`, UI copy |
| 019 | new lint config, all five `package.json` files, CI, `CLAUDE.md`, four one-line fixes |
| 020 | `rules.ts`, `organize.ts` (assign), `catalog-views.ts` (move targets), `admin.ts`, `apps/web/src/app/actions.ts`, `resources/actions.ts`, the Rules page, new `components/admin/rule-controls.tsx`, `components/catalog/catalog-dialogs.tsx` |
| 021 | `principal.ts` (AI client list, disconnect, consent check), `dashboards.ts` (restore), `canvas.tsx`, `apps/web/src/app/actions.ts`, `settings/ai`, the dashboard page, two new components; deletes `settings/ai-clients.ts` |
| 022 | `packages/mcp/src/index.ts`, `health.ts` (new report), `catalog.ts` (resource row), `scopes.ts` (one description), `README.md`, `docs/adr/0004-mcp.md`, the end-to-end script |
| 023 | new `packages/core/src/connector-runtime.ts`, `connectors.ts`, `config.ts` (connection validation), `admin.ts`, schema and one migration, `instrumentation.ts`, `apps/web/scripts/command.ts`, `apps/web/src/app/actions.ts`, the Connections page, new `components/admin/sync-now-button.tsx`, `docs/adr/0006`, `docs/deploy.md`, `.env.example` |
| 024 | new `packages/core/src/connectors/cloudflare.ts`, `connector-runtime.ts` (one entry), `command.example.yaml`, `command.demo.yaml`, `docs/connectors/cloudflare.md`, `docs/deploy.md`, `README.md` |
| 025 | `docs/design/docker-connector.md`, prototype `packages/core/src/connectors/docker.ts` and its test |
| 026 | `docs/design/uptime-checker.md`, prototype `packages/core/src/safe-fetch.ts` and its test |
| 027 | `changesets/validate.ts` (two lookups) |
