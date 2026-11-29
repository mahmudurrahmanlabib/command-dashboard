# Plan 017: A stored layout that fails validation is shown degraded, never as an empty dashboard

> **Executor instructions**: Read `plans/EXECUTOR.md` first. Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the next step. If anything in the
> "STOP conditions" section occurs, stop and report; do not improvise. When done, update the status row for this
> plan in `plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 4ed936b..HEAD -- packages/core/src/layout.ts packages/core/src/dashboards.ts packages/core/src/changesets/validate.ts apps/web/src/components/dashboard/canvas.tsx "apps/web/src/app/(app)/d/[dashboardId]/page.tsx" apps/web/src/app/actions.ts`
> All of these are expected to have changed. Plan 005 edited the `update_dashboard` case in `validate.ts`; plan
> 006 edited `normalizeLayout`, `buildTemplateLayout` and the editor's save in `canvas.tsx`; plan 013 edited
> `createDashboard` and the title check in `saveDashboardLayout`; plan 016 edited `getDashboard` (how widget
> data is loaded) and the dashboard page; plan 004 moved the action wrapper. Read each file as it is now and
> match the excerpts below by content. Stop only if `parseStoredLayout` or the single line in `validate.ts` that
> calls it is gone.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: MED (changes how every stored layout is read)
- **Depends on**: plans/005, plans/006, plans/016
- **Category**: bug
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

A dashboard's layout is one JSON document. Every time it is read it is re-validated, and if **any** widget in it
fails validation the whole document is replaced by an empty layout. Nothing fails today, but the first release
that retires a widget type, raises a minimum size or tightens a widget's settings will make every affected
dashboard say "This dashboard is empty". From there one click loses the work: the editor starts from the empty
layout, the save is accepted because the revision still matches, and the real layout is overwritten. An AI
update is just as dangerous, because the review screen compares the proposal with the same empty layout and
shows no "Removes N widgets" warning. After this plan only the widgets that fail are left out, the page says so,
saving over them needs an explicit yes, and a proposal that drops them is flagged to the reviewer.

## Current state

Files:

- `packages/core/src/layout.ts` — `normalizeLayout`, `parseStoredLayout`, `toLayoutInput`, `EMPTY_LAYOUT`.
- `packages/core/src/dashboards.ts` — `getDashboard`, `saveDashboardLayout`.
- `packages/core/src/changesets/validate.ts` — the `update_dashboard` case and `diffLayouts`.
- `apps/web/src/components/dashboard/canvas.tsx` — the dashboard view and editor.
- `apps/web/src/app/(app)/d/[dashboardId]/page.tsx` — loads the dashboard and renders `DashboardCanvas`.
- `apps/web/src/app/actions.ts` — `saveLayoutAction`.

The all-or-nothing read (`packages/core/src/layout.ts`, end of file):

```ts
/** Read a layout from the database (stored form uses sectionId) and re-validate it. */
export function parseStoredLayout(value: unknown): Layout {
  const v = value as Partial<Layout> | null;
  if (!v || !Array.isArray(v.sections) || !Array.isArray(v.widgets)) return EMPTY_LAYOUT;
  const { layout, issues } = normalizeLayout(toLayoutInput(v as Layout));
  if (!layout) {
    console.warn("[layout] stored layout failed validation", issues.slice(0, 5));
    return EMPTY_LAYOUT;
  }
  return layout;
}
```

`normalizeLayout` returns `{ layout?, issues }`. Each issue has a `path`. Problems with one widget have paths
that start with `widgets.<index>` (for example `widgets.3.type`, `widgets.3.config.text`, `widgets.3.position`).
Note that it validates in two stages: the overall shape first (an unknown `type` fails here and nothing else is
reported), then each widget's settings. So removing the widgets named in the first set of issues can reveal
more on the next call.

Callers of `parseStoredLayout` (found with `grep -rn "parseStoredLayout" packages apps --include='*.ts'`):

| Caller | Uses it for | After this plan |
|---|---|---|
| `packages/core/src/dashboards.ts`, `getDashboard` | the layout the page renders and edits | switches to the new function and reports what was left out |
| `packages/core/src/changesets/validate.ts`, `update_dashboard` | the "before" side of the review diff | switches to the new function and counts left-out widgets as removed |
| `packages/core/src/home.ts`, `listDashboardSummaries` | widget counts on dashboard cards | no change (gets the readable widgets instead of none) |
| `packages/core/src/catalog-views.ts` (dashboards that mention a product or resource) | finding references | no change |
| `apps/web/scripts/seed-demo.ts` | checking whether a demo dashboard already has an uptime widget | no change |

The page reads and edits whatever `getDashboard` returns (`dashboards.ts`, `getDashboard`):

```ts
  const layout = parseStoredLayout(row.layout);
  ...
  return { dashboard: { ... }, layout, data, canEdit: ctx.can("dashboard:write", row.organizationId) };
```

The save accepts any valid layout when the revision matches (`dashboards.ts`, `saveDashboardLayout`):

```ts
    if (current.revision !== input.baseRevision) {
      throw new CommandError("conflict", `Someone else changed this dashboard (now at revision ${current.revision}). Reload to see their changes.`, { currentRevision: current.revision });
    }
    await assertLayoutRefsInOrg(tx, ctx, layout, current.organizationId);
```

The review diff (`validate.ts`, `update_dashboard` case):

```ts
        const diff = newLayout ? diffLayouts(d.layout ? parseStoredLayout(d.layout) : null, newLayout) : null;
        if (diff?.removed) report.warnings.push(`Removes ${diff.removed} widget${diff.removed === 1 ? "" : "s"}`);
```

The editor (`canvas.tsx`): `startEditing` copies `props.layout` into the draft; `save` calls
`saveLayoutAction(props.dashboard.id, props.dashboard.revision, input, title)` and shows `res.error` in a toast.
The page body starts with `{props.banner}` and, when there are no sections, a card that says "This dashboard is
empty". `AddWidgetDialog` in the same file is the dialog pattern to copy: `Dialog` / `DialogContent` (with
`className="gap-5 border bg-[var(--card)] ring-0 sm:max-w-[540px]"` and the inline radius, padding and border
color) / `DialogHeader` + `DialogTitle className="disp"` / `DialogFooter` with a `pill` Cancel button and a
`pill solid` confirm button.

Design vocabulary to reuse (ADR-0010; do not add colors or components): amber means warning. Use the `card`
class for the notice box and `<Chip tone="warn">` from `@/components/cmd/primitives` for its label. The orange
notched banner (`nc hot`, used by `components/dashboard/pending-banner.tsx`) means "waiting for you to approve";
do not use it for this.

Nothing is lost when a person does confirm: every saved revision is also copied to `dashboard_version`, and the
stored layout is never rewritten by a read.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Typecheck | `pnpm typecheck` | exit 0 |
| The new test file | `pnpm --filter @command/core exec vitest run test/layout-degraded.test.ts` | all pass |
| All core tests | `pnpm test` | all pass |
| Production build | `pnpm build` | exit 0 (not re-run during planning) |

## Scope

**In scope**:

- `packages/core/src/layout.ts` (`parseStoredLayout`, plus the new `readStoredLayout`)
- `packages/core/src/dashboards.ts` (`getDashboard`'s first lines and return value; the guard in `saveDashboardLayout`)
- `packages/core/src/changesets/validate.ts` (the two diff lines quoted above)
- `apps/web/src/app/actions.ts` (`saveLayoutAction` only: one more optional parameter)
- `apps/web/src/app/(app)/d/[dashboardId]/page.tsx` (pass one more prop)
- `apps/web/src/components/dashboard/canvas.tsx` (the notice, the confirm dialog, the save call)
- `packages/core/test/layout-degraded.test.ts` (create)

**Out of scope** (do NOT touch):

- `normalizeLayout` and the widget definitions in `packages/core/src/widgets.ts`. This plan does not change
  what is valid, only what happens to a stored document that is no longer valid.
- `home.ts`, `catalog-views.ts`, `seed-demo.ts`: they keep calling `parseStoredLayout`.
- `packages/mcp/src/index.ts` (`get_dashboard` keeps returning the readable layout).
- Rewriting or "repairing" stored layouts in the database. Reads never write.
- A restore-version control: plan 021.

## Git workflow

- Branch `improve/017-degraded-layout-not-empty` from `improve/integration`, own worktree.
- Commit the core change and the UI change separately, one plain sentence each, for example
  `A stored layout with a broken widget keeps its other widgets`.
- Never push.

## Steps

### Step 1: Write the tests first

Create `packages/core/test/layout-degraded.test.ts`, modeled on `packages/core/test/core.test.ts` (its `ui()`,
`ai()` and `ctxFor()` helpers, and lines 89-91 for inserting a workspace and a dashboard row directly). Id
prefix `ld`. Seed one user who owns one organization, one workspace, and two dashboards at revision 1:

- `healthy`: one section, three `markdown` widgets (`config: { text: "a" }`), built with `normalizeLayout`.
- `damaged`: the same layout, then stored with the **second** widget's `type` changed to `"retired-widget"`
  (build the object in the test: `{ ...layout, widgets: layout.widgets.map((w, i) => (i === 1 ? { ...w, type: "retired-widget" } : w)) }`).

Tests:

1. **"keeps the widgets that still validate"** (pure): `readStoredLayout(damagedJson)` returns a layout with 2
   widgets, `dropped` of length 1 whose entry has the dropped widget's `id`, `type: "retired-widget"` and a
   non-empty `reason`, and `unreadable: false`.
2. **"finds problems that only show after the first pass"** (pure): additionally give the third widget
   `config: { text: "a", extra: 1 }` (the markdown settings are strict). Expect 1 widget kept, 2 dropped.
3. **"reports a document it cannot read at all"** (pure): a stored value whose first section has an empty title
   → an empty layout, `unreadable: true`. A `null` value → an empty layout, `unreadable: false`, nothing dropped.
4. **"a healthy layout reads exactly as before"** (pure): `readStoredLayout(healthyJson)` equals
   `{ layout: <the same layout>, dropped: [], unreadable: false }`, and `parseStoredLayout(damagedJson)` returns
   the 2-widget layout.
5. **"the dashboard reports what was left out"**: `getDashboard` on `damaged` returns 2 widgets and
   `degraded: { dropped: 1, unreadable: false }`; on `healthy` it returns `degraded: null`.
6. **"saving over a damaged layout needs an explicit yes"**: `saveDashboardLayout` on `damaged` with a valid
   one-widget layout and `baseRevision: 1` rejects with `{ code: "invalid" }`; the row is still at revision 1
   and its stored `layout.widgets` still has 3 entries. The same call with `acknowledgeDropped: true` succeeds
   and the row is at revision 2. Saving `healthy` without the flag succeeds.
7. **"a proposal that drops unreadable widgets is flagged"**: re-create the damaged row (or use a third
   dashboard), propose `update_dashboard` with `baseRevision: 1` and a layout that keeps only the first widget
   (send its `id`). Expect the operation's `warnings` to contain a string matching `/Removes 2 widgets/` and
   `/can no longer read/`.

**Verify**: `pnpm --filter @command/core exec vitest run test/layout-degraded.test.ts` → does not compile or
fails (`readStoredLayout` does not exist).

### Step 2: Read stored layouts widget by widget

In `layout.ts` add, and export:

```ts
export type DroppedWidget = { id: string; type: string; reason: string };
export type StoredLayoutRead = { layout: Layout; dropped: DroppedWidget[]; unreadable: boolean };

/**
 * Read a layout from the database and re-validate it. A widget that no longer
 * validates (its type was retired, its settings tightened) is left out and
 * listed in `dropped`; the rest of the dashboard still renders.
 */
export function readStoredLayout(value: unknown): StoredLayoutRead
```

Behavior:

- Not an object with `sections` and `widgets` arrays → `{ layout: EMPTY_LAYOUT, dropped: [], unreadable: false }`
  (same as today).
- Otherwise loop, at most 4 times: call `normalizeLayout(toLayoutInput(candidate))`. If it returns a layout,
  stop. Else collect the widget indexes named by issues whose path matches `/^widgets\.(\d+)(\.|$)/`. If any
  issue does **not** match (a section problem, too many widgets), or no index was collected, return
  `{ layout: EMPTY_LAYOUT, dropped: [], unreadable: true }`. Otherwise record each of those widgets in
  `dropped` (`id` and `type` coerced with `String(...)`, `reason` = that widget's first issue message), remove
  them from the candidate, and try again. Issue indexes refer to the candidate of **that** pass, not to the
  original document, so look the widget up in the current candidate before removing it.
- Still no layout after the last pass → `unreadable: true` with an empty layout.
- Keep the existing `console.warn`, once, with the number dropped.

Then make `parseStoredLayout` a one-liner: `return readStoredLayout(value).layout;` and update its comment to
say it is the best-effort read for callers that only need the widgets.

**Verify**: tests 1 to 4 pass. `pnpm test` → nothing else regresses.

### Step 3: Report it from `getDashboard`, guard the save

`getDashboard`: use `readStoredLayout(row.layout)`; add to the returned object
`degraded: read.dropped.length || read.unreadable ? { dropped: read.dropped.length, unreadable: read.unreadable } : null`.

`saveDashboardLayout`: add `acknowledgeDropped?: boolean` to the input type. Inside the transaction, after the
revision check and before `assertLayoutRefsInOrg`:

```ts
    const stored = readStoredLayout(current.layout);
    if ((stored.dropped.length || stored.unreadable) && !input.acknowledgeDropped) {
      throw new CommandError("invalid", "This dashboard has widgets Command can no longer read. Saving removes them for good.", { dropped: stored.dropped.length, unreadable: stored.unreadable });
    }
```

**Verify**: tests 5 and 6 pass.

### Step 4: Count left-out widgets in the review diff

In `validate.ts`, `update_dashboard` case, replace the two quoted lines: read the "before" side with
`readStoredLayout(d.layout)` (when `d.layout` is set), diff against `before.layout`, then add to `diff.removed`
the number of `before.dropped` widgets whose id is not in the new layout. When any were added, word the warning
`Removes N widgets (M of them Command can no longer read)`; otherwise keep today's wording exactly. If the
stored document is `unreadable`, push the warning `Replaces a layout Command can no longer read`.

**Verify**: test 7 passes. `pnpm test` → exit 0.

### Step 5: Tell the person, and ask before saving

- `apps/web/src/app/actions.ts`: `saveLayoutAction(dashboardId, baseRevision, layout, title?, acknowledgeDropped?)`
  passes the flag through to `saveDashboardLayout`. Nothing else in the file changes.
- The dashboard page: pass `degraded={d.degraded}` to `DashboardCanvas`.
- `canvas.tsx`:
  - add `degraded: { dropped: number; unreadable: boolean } | null` to `Props`;
  - directly under `{props.banner}`, when `props.degraded` is set, render a `card` (padding 18, `role="status"`)
    with `<Chip tone="warn">Needs attention</Chip>` and one sentence:
    "{n} widget{s} on this dashboard can no longer be shown after an update to Command. Everything else is
    unchanged. Saving the layout removes {it/them} for good." For `unreadable`, say "This dashboard's layout
    can no longer be read after an update to Command. It is still stored. Saving a new layout replaces it."
  - when `props.degraded` is set, do not show the "This dashboard is empty" card for an `unreadable` layout
    (the notice already explains it);
  - `save` takes an optional `acknowledged` flag. Pressing "Save layout" while `props.degraded` is set opens a
    confirm dialog instead of saving. Copy the `Dialog` markup from `AddWidgetDialog` in the same file: title
    "Save and remove what can't be shown?", one sentence of body text repeating the count, a `pill` "Cancel"
    and a `pill bad` "Save and remove". Confirming calls the action with `acknowledgeDropped: true`.

**Verify**: `pnpm typecheck` → exit 0. `pnpm build` → exit 0.

### Step 6: Full check

**Verify**: `pnpm typecheck && pnpm test` → exit 0 with 7 new tests passing.

## Test plan

New file `packages/core/test/layout-degraded.test.ts`, seven tests (Step 1). Tests 5, 6 and 7 are the
regression tests: on the old code the damaged dashboard reads as empty, the save succeeds silently, and the
proposal shows no removal warning. The UI part is covered by typecheck and build; say in your report that it
was not exercised in a browser.

## Done criteria

- [ ] `pnpm typecheck` exits 0
- [ ] `pnpm test` exits 0 with the seven new tests passing
- [ ] `pnpm build` exits 0
- [ ] `grep -n "export function readStoredLayout" packages/core/src/layout.ts` shows one match
- [ ] `grep -n "acknowledgeDropped" packages/core/src/dashboards.ts apps/web/src/app/actions.ts apps/web/src/components/dashboard/canvas.tsx` shows a match in each file
- [ ] `git status` shows only the seven in-scope files (plus `plans/README.md`)
- [ ] `plans/README.md` status row updated

## STOP conditions

- `normalizeLayout`'s issue paths for a single widget no longer start with `widgets.<index>` (plan 006 or a
  later change altered them). The per-widget salvage depends on that.
- Any existing test changes its result because `parseStoredLayout` now returns a partial layout instead of an
  empty one. Report which; do not adjust the test.
- A healthy stored layout comes back with a non-empty `dropped` list in test 4. That would mean every dashboard
  shows the notice: stop.
- The save guard would need to run outside the transaction, or needs a second database read that plan 016's
  version of `saveDashboardLayout` does not allow.

## Merge note

Merge **before plan 021** (wave 4): 021 adds "restore an earlier version" to `dashboards.ts` and the dashboard
page, and its restore path should go through the same guard. Plans 005, 006, 013 and 016 are already merged
when this plan starts; it edits different lines of the same files.

## Deploy notes

None. After any later release that changes a widget's rules, the operator can find affected dashboards by the
"Needs attention" notice, or in the server log lines that start with `[layout]`.

## Maintenance notes

- Whoever retires a widget type or tightens its settings should prefer a migration that rewrites stored
  layouts. This plan is the safety net, not the upgrade path.
- `getDashboard`'s `degraded` field is also what an API or MCP client would need to warn a user; it is not
  exposed over MCP yet.
- Reviewers: check that no read path writes the reduced layout back, and that the confirm dialog's destructive
  button is the only way the editor sends `acknowledgeDropped: true`.
