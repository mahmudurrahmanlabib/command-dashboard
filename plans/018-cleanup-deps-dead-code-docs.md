# Plan 018: Unused dependencies, dead components, stale docs and misleading copy are gone

> **Executor instructions**: Read `plans/EXECUTOR.md` first. Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the next step. If anything in "STOP
> conditions" occurs, stop and report; do not improvise. When done, update this plan's row in `plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 4ed936b..HEAD -- apps/web/package.json apps/web/src/components apps/web/src/app/\(app\)/connections apps/web/src/app/\(app\)/inbox apps/web/src/app/\(app\)/rules README.md docs/security/threat-model.md docs/adr/0008-health.md packages/core/src/orgs.ts packages/core/src/catalog.ts`
> Plans 004, 012 and 016 ran before this one and edited some of these components and pages. That is expected:
> read each file as it is now and match the excerpts below by content. Before deleting anything, re-run the
> "no importers" greps in step 2 yourself; a hit that was not there at `4ed936b` is a STOP condition.

## Status

- **Priority**: P3
- **Effort**: M
- **Risk**: LOW
- **Depends on**: 004, 012, 016
- **Category**: tech-debt, docs
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

The redesign left things behind. The web app declares five packages it never imports, one of which drags a
whole command-line toolchain and a known advisory into the production dependency tree. Two components and two
core functions have no callers. The same resource type gets a different icon and a different plural on
different screens because three icon maps and five plural maps have drifted; the Today strip prints "3 urls"
and "1 customs". The README, the threat model and one ADR state things that are no longer true, and the UI
tells people that connectors "sync on their own schedule" when nothing syncs yet. None of this is dangerous;
all of it misleads the next reader.

## Current state

**Dependencies** (`apps/web/package.json`, checked by grep over `apps/web/src`, `apps/web/scripts` and the
config files):

- `"cn": "^0.5.2"` (line 26): never imported. The `cn()` used everywhere is the local helper in
  `apps/web/src/lib/utils.ts`.
- `"recharts": "3.8.0"`: imported only by `apps/web/src/components/ui/chart.tsx`, and nothing imports that
  file. Health charts are plain SVG (`components/health/health-widgets.tsx` header comment says so).
- `"yaml": "2.9.1"` and `"zod": "4.6.7"`: never imported in `apps/web`. `@command/core` declares and uses both.
- `"shadcn": "^4.23.0"`: its only use is `@import "shadcn/tailwind.css";` in `apps/web/src/app/globals.css:3`,
  resolved at build time. `pnpm audit --prod` reports a moderate minimatch advisory through it.
- `"next-themes": "^0.4.6"`: used; the lockfile resolves it to `0.4.6`. The lockfile resolves `shadcn` to
  `4.23.0`. Every other dependency is pinned exactly.
- The `auth` devDependency **is** used (by the `auth:generate` script). Keep it.

**Dead code** (no importer anywhere in `apps/`, `packages/*/src`, `packages/*/scripts`, `packages/core/test`):

- `apps/web/src/components/resource-row.tsx` (exports `ResourceList`).
- `apps/web/src/components/status-badge.tsx` (a two-line re-export "kept for existing imports").
- `ProvenanceBadge` in `apps/web/src/components/resource-bits.tsx:47-64`.
- `listWorkspaces` in `packages/core/src/orgs.ts:42-50` and `recentlyChangedResources` in
  `packages/core/src/catalog.ts:277-279` (its removal leaves the `desc` import in that file unused).

**Resource-type helpers, in five places:**

| File | What it defines |
|---|---|
| `components/resource-bits.tsx:18-82` | `TYPE_ICON`, `TYPE_LABEL`, `ResourceIcon`, `safeHref` (returns `undefined`), `hostOf` (host only, `""` on failure) |
| `components/dashboard/resource-type.tsx:18-71` | identical `TYPE_ICON` and `TYPE_LABEL`, `typePlural(type, n)`, `TypeIcon`, `safeHref` (returns `null`), `hostOf` (host **and path**, the input on failure) |
| `components/organize/bits.tsx:21-43, 110` | a **different** icon map (`container: ServerIcon`, `server: HardDriveIcon`, `monitor: ActivityIcon`, `service: CogIcon`, `custom: BoxIcon`), lowercase `TYPE_PLURAL`, `hostOf` (host or `null`) |
| `components/catalog/resource-facts.tsx:12-25` | title-case `TYPE_PLURAL` ("Containers") and `TYPE_ORDER` |
| `components/organize/review-sections.tsx:45` | another lowercase `PLURAL` map |
| `components/shell/today-strip.tsx:8` | a `PLURAL` map with keys that are not resource types (`database`, `link`) and without `url`, `monitor`, `custom`; line 15 uses the raw type as the singular |
| `components/home/org-card.tsx:20` | an inline `repository → repositories` special case |

The resource types are `application, domain, server, container, repository, monitor, url, service, custom`
(`RESOURCE_TYPES` and the type `ResourceType` in `packages/core/src/widgets.ts:9-20`).

**Two "Run rules now" buttons:** `components/admin/run-rules-button.tsx` (prop `waiting`, used by
`app/(app)/rules/page.tsx:48`) and `RunRulesButton` in `components/review-actions.tsx:136-163` (prop
`className`, used by `app/(app)/inbox/page.tsx:86`). The second one's comment and `title` say "Connectors sync
on their own schedule."

**No connector sync exists yet.** `syncConnection` is called only by tests; there is no scheduler. Plan 023
builds it. Until then `app/(app)/connections/page.tsx` shows the badge `"all syncing"` (line 58) whenever no
connection is failing or stale, including when none has ever synced.

**Docs:**

- `README.md:7` "Status: Phase 0 (technical validation)"; `:56` "six widget types" (the registry has ten);
  `:61` "Integration tests (24)" (there are 69 and growing); `:63` lists "command palette" as not done, but the
  ⌘K search dialog exists (`components/shell/search-dialog.tsx`). The checklist does not mention the screens
  the app now has: Home, organization page, Dashboards and the editor, Products and the product page,
  Resources and the resource page, Unassigned, Review, Rules, Connections, Settings (people and access, AI
  clients, account), sign-in, two-factor and consent.
- `docs/security/threat-model.md:5` date `2026-11-05`; `:60` "No MFA yet" (two-factor is built, see its own
  T12 row); `:47`, `:54`, `:55` end with a bare "Tested." and name no test; T8 (`:35`) says "Verified by: code
  review. Connector UI is Phase 1." although a read-only Connections page and redaction tests exist.
- `docs/adr/0008-health.md:14` says "The UI draws them with shadcn charts (Recharts)."

## Commands you will need

| Purpose | Command | Expected |
|---|---|---|
| Typecheck | `pnpm typecheck` | exit 0 |
| Tests | `pnpm test` | all pass |
| Install after editing `package.json` | `pnpm install` | exit 0; lockfile shrinks |
| Audit | `pnpm audit --prod` | the minimatch advisory via `shadcn` is gone; the esbuild one via better-auth may remain |
| Build | `pnpm build` | exit 0 (not re-run during planning) |

## Scope

**In scope**:
- `apps/web/package.json`, `pnpm-lock.yaml`
- Delete: `apps/web/src/components/ui/chart.tsx`, `components/resource-row.tsx`, `components/status-badge.tsx`,
  `components/resource-bits.tsx`, `components/dashboard/resource-type.tsx`
- Create: `apps/web/src/components/cmd/resource-type.tsx`
- Edit, for imports and the items below only: the importers of the deleted helper files (listed in step 3),
  `components/organize/bits.tsx`, `components/catalog/resource-facts.tsx`,
  `components/organize/review-sections.tsx`, `components/shell/today-strip.tsx`, `components/home/org-card.tsx`,
  `components/admin/run-rules-button.tsx`, `components/review-actions.tsx`, `app/(app)/inbox/page.tsx`,
  `app/(app)/rules/page.tsx`, `app/(app)/connections/page.tsx`
- `packages/core/src/orgs.ts`, `packages/core/src/catalog.ts` (the two deletions only)
- `README.md`, `docs/security/threat-model.md`, `docs/adr/0008-health.md`
- `plans/README.md` (your status row only)

**Out of scope**:
- The `workspace` table and `ensureDefaultWorkspace`. ADR-0002 keeps workspaces for a later screen.
- The many "on every sync" phrases that describe how rules behave (Rules page, product page, review screens).
  They are the designed wording and become true with plan 023. Only the two false statements in step 5 change.
- `apps/web/src/components/ui/*` other than `chart.tsx`. Stock components stay even if unused.
- Colors, spacing or layout of any screen. `apps/web/src/app/globals.css` is not edited.
- Upgrading any dependency version.

## Git workflow

- Branch `improve/018-cleanup-deps-dead-code-docs` from `improve/integration`.
- One commit per step. Message is one plain sentence, e.g. `One module names, labels and pluralizes resource types`.
- Do not push.

## Steps

### Step 1: Dependencies

Re-run the greps (`grep -rnE "from ['\"](cn|recharts|yaml|zod)['\"]" apps/web/src apps/web/scripts
apps/web/*.ts`): the only hit must be `ui/chart.tsx`. Delete `ui/chart.tsx`. In `apps/web/package.json` remove
`cn`, `recharts`, `yaml`, `zod`; move `shadcn` to `devDependencies` as `"4.23.0"`; pin `next-themes` to
`"0.4.6"`. Run `pnpm install`.

**Verify**: `grep -n '"\^' apps/web/package.json` → no output. `pnpm typecheck` → exit 0. `pnpm build` → exit 0
(this proves `shadcn/tailwind.css` still resolves and nothing needed the removed packages).
`pnpm audit --prod` → no advisory whose path starts with `apps__web>shadcn`.

### Step 2: Dead code

For each name, grep the whole repository first (`grep -rn "<name>" apps packages --include='*.ts'
--include='*.tsx' --exclude-dir=node_modules --exclude-dir=.next`): the only hits may be the definition itself.
Then delete `resource-row.tsx`, `status-badge.tsx`, `listWorkspaces`, `recentlyChangedResources` (and the unused
`desc` import). `ProvenanceBadge` goes with its file in step 3.

**Verify**: `pnpm typecheck` → exit 0. `pnpm test` → all pass.

### Step 3: One resource-type module

Create `apps/web/src/components/cmd/resource-type.tsx` (no `"use client"`, no hooks, so server and client
components can both import it). Import the type only, `import type { ResourceType } from "@command/core";`, so
nothing from core is bundled for the browser. Type every map as `Record<ResourceType, …>`: adding a resource
type in core then fails `pnpm typecheck` here until it has an icon and names. It exports:

- `TYPE_ICON` (the map from `resource-bits.tsx`), `TYPE_LABEL` (singular, title case), `TYPE_PLURAL` (title
  case, from `resource-facts.tsx`), `TYPE_ORDER` (from `resource-facts.tsx`)
- `typeNoun(type: string, n: number): string`, lowercase, for counts: `application(s)`, `domain(s)`,
  `server(s)`, `container(s)`, `repository`/`repositories`, `monitor(s)`, `link(s)` for `url`,
  `service(s)`, `resource(s)` for `custom` and for any unknown type
- `TypeIcon({ type, className, size = 16 })` (from `dashboard/resource-type.tsx`; unknown type → `PuzzleIcon`)
- `safeHref(url): string | undefined` (http and https only) and two host helpers with honest names:
  `hostOf(url): string` (host only, `""` when missing or unparsable) and `hostAndPath(url): string` (the
  dashboard behavior)

Then switch every site to it and delete `resource-bits.tsx` and `dashboard/resource-type.tsx`:

- importers of `resource-bits` at `4ed936b`: `app/(app)/r/[resourceId]/page.tsx:9`,
  `app/(app)/p/[productId]/page.tsx:23`, `components/catalog/resource-facts.tsx:8`,
  `components/catalog/catalog-dialogs.tsx:14`, `components/catalog/resource-table.tsx:8`. Its `ResourceIcon`
  becomes `<TypeIcon … className="shrink-0 …" />`.
- importers of `dashboard/resource-type`: `app/(app)/o/[orgId]/page.tsx:7`, `components/forms/org-forms.tsx:11`,
  `components/dashboard/widgets.tsx:16`, `components/dashboard/pending-banner.tsx:5`,
  `components/dashboard/canvas.tsx:19`. Their `hostOf` becomes `hostAndPath`; `typePlural(t, n)` becomes
  `typeNoun(t, n)`; where code compared `safeHref(...)` with `null`, compare with `undefined`.
- `components/organize/bits.tsx`: delete `TYPE_ICONS` and `TYPE_PLURAL`; its `ResourceIcon` keeps its own
  frame, flag and app-logo handling but takes the icon from `TYPE_ICON`; its nullable `hostOf` stays (callers
  rely on `null`) but calls the shared one. `app/(app)/inbox/page.tsx:22` uses `typeNoun`.
- `components/catalog/resource-facts.tsx`: re-export `TYPE_PLURAL` and `TYPE_ORDER` from the new module so its
  own importers do not change.
- `components/organize/review-sections.tsx:45,80`, `components/shell/today-strip.tsx:8,15`,
  `components/home/org-card.tsx:20`: delete the local maps and use `typeNoun`.

**Verify**: `pnpm typecheck` → exit 0. `grep -rnE "PLURAL: Record|TYPE_ICONS?: Record|TYPE_LABEL: Record"
apps/web/src` → hits only in `components/cmd/resource-type.tsx`. `grep -rn "resource-bits\|dashboard/resource-type"
apps/web/src` → no output. `pnpm build` → exit 0.

### Step 4: One "Run rules now" button

Keep `components/admin/run-rules-button.tsx` and give it both callers:
`RunRulesButton({ waiting, className = "pill solid" }: { waiting?: number; className?: string })`. Keep its icon
and its toast wording. Its `title` is the waiting count when `waiting` is given, otherwise
`"Runs your rules over Unassigned now."`. Delete `RunRulesButton` from `components/review-actions.tsx` together
with the imports only it used, fix that file's header comment, and import the kept one in
`app/(app)/inbox/page.tsx`.

**Verify**: `grep -rn "export function RunRulesButton" apps/web/src` → exactly one hit. `pnpm typecheck` → exit 0.

### Step 5: Copy that promises a sync that does not happen

- `app/(app)/connections/page.tsx`: the "Problems" stat badge reads `"not syncing yet"` (tone `default`) when
  no shown connection has a `lastSyncAt`; otherwise unchanged. In the "On every sync" card, add one paragraph
  above the steps, styled like the paragraph in the card above it (`<p className="m-0" style={{ color:
  "var(--muted)" }}>`): `Automatic sync is not available yet. This is what will happen once it is.`
- `grep -rn "on their own schedule" apps/web/src` must return nothing after step 4.

**Verify**: `pnpm typecheck` → exit 0. `grep -rn "not available yet" "apps/web/src/app/(app)/connections/page.tsx"` → one hit.

### Step 6: Docs that are true

- `README.md`: status line says the core loop is built on demo data and connectors are next, still "not ready
  for production". In the checklist remove hard-coded counts ("six widget types" → name the kinds: links,
  lists, product summary, notes, clock and four health widgets; "Integration tests (24)" → "Integration tests
  (`pnpm test`)"), add one checked item listing the screens from "Current state", and move "command palette"
  out of the unchecked line into a checked "⌘K search". Keep the unchecked items that are still open. Before
  writing any count, verify it by command; prefer no count.
- `docs/security/threat-model.md`: add an "updated 2026-11-20" to the date line; delete "No MFA yet (Better
  Auth `two-factor`)." and keep the lockout sentence; replace each bare "Tested." with the test file that
  proves it **if that file exists in the repository now** (`packages/core/test/logos.test.ts` for image
  isolation; look in `apps/web/test/` for the endpoint-list and media-header tests that plans 010 and 015 add),
  otherwise write "Checked by hand on 2026-11-16."; T8's "Verified by" names `packages/core/test/admin.test.ts`
  and `overview.test.ts` (redaction) and drops "Connector UI is Phase 1."
- `docs/adr/0008-health.md:14`: "The UI draws them as plain SVG
  (`apps/web/src/components/health/health-widgets.tsx`)." Add a first line to the file in the style of
  `docs/adr/0003-auth.md`'s update note: `> **Update 2026-11-20:** the charts are plain SVG; Recharts was never used and is removed.`

**Verify**: `grep -n "No MFA yet\|Recharts)\.\|Integration tests (24)\|six widget types" README.md docs/security/threat-model.md docs/adr/0008-health.md` → no output.

## Test plan

No new behavior, so no new test file. The safety net is `pnpm typecheck` (every renamed import), `pnpm test`,
and `pnpm build`. If plan 001's web test setup exists, add `apps/web/test/resource-type.test.ts`: `typeNoun`
for each of the nine types at 1 and 2 and for an unknown type; `safeHref` keeps `https://a.test/x` and returns
`undefined` for a non-http scheme and for garbage; `hostOf` versus `hostAndPath` for a URL with a path.

## Done criteria

- [ ] `pnpm typecheck`, `pnpm test` and `pnpm build` exit 0
- [ ] `grep -nE '"(cn|recharts|yaml|zod)"' apps/web/package.json` returns nothing; `shadcn` is under `devDependencies`
- [ ] The five files listed under "Delete" do not exist
- [ ] Every verification grep in steps 3 to 6 gives the stated result
- [ ] `git diff --name-only improve/integration...HEAD` lists only in-scope files
- [ ] `plans/README.md` row for 018 is `DONE`

## STOP conditions

- A "no importers" grep finds a caller that did not exist at `4ed936b` (an earlier plan started using the
  component or function). Leave that item alone and report it.
- `pnpm build` fails after step 1 because something resolved `zod`, `yaml` or `shadcn/tailwind.css` through
  `apps/web`'s own dependencies. Restore that one dependency and report which import needed it.
- `pnpm install` changes the resolved version of any package you did not touch.
- Making a map `Record<ResourceType, …>` requires importing a value (not a type) from `@command/core` into a
  client component.
- Step 3 would change what a screen shows beyond the differences listed under "Deploy notes".

## Deploy notes

Visible changes, all intended: Unassigned and Review now use the same type icons as every other screen (they
had their own for containers, servers, monitors, services and "other"); the Today strip says "3 links" and "1
resource" instead of "3 urls" and "1 customs"; a count of the `custom` type reads "resources" everywhere; the
Unassigned "Run rules now" button has the Rules page's icon and messages; the Connections page says sync is not
available yet. If the owner prefers the Organize icons, change the five entries in
`components/cmd/resource-type.tsx`; there is now one place.

## Maintenance notes

- Plan 019 (lint) runs after this plan so it does not have to fix files deleted here.
- Plan 023 makes sync real: it removes the "not available yet" paragraph and the "not syncing yet" badge.
- Adding a resource type: add it to `RESOURCE_TYPES` in core; `pnpm typecheck` then points at the one web file
  to update.
- Reviewers: check that no `"use client"` file gained a value import from `@command/core`, and that
  `organize/bits.tsx`'s flagged and app-logo icon paths are untouched.
