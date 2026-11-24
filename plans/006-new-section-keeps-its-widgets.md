# Plan 006: Widgets added to a new dashboard section stay in that section

> **Executor instructions**: Read `plans/EXECUTOR.md` first. Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the next step. If anything in the
> "STOP conditions" section occurs, stop and report; do not improvise. When done, update the status row for this
> plan in `plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 4ed936b..HEAD -- apps/web/src/components/dashboard/canvas.tsx packages/core/src/layout.ts`
> If either changed, compare the "Current state" excerpts against the live code (match by content, not line
> number). A real mismatch is a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

In the dashboard editor a person can add a section and put widgets in it. On save, the editor refers to a new
section by its **title**, and the server resolves a title to the **first** section that has it. So when the new
section's title matches an existing one, every widget added to the new section is silently saved into the older
section and the new section is saved empty. No error is shown. It happens easily: the editor's default name is
`Section <count + 1>`, which repeats an existing name after any section was deleted, and people naturally add a
second "Health" or "Overview". After this plan the editor refers to every section by id, and the server refuses
an ambiguous title instead of guessing.

## Current state

Files:

- `apps/web/src/components/dashboard/canvas.tsx` — the dashboard view and editor (a client component).
- `packages/core/src/layout.ts` — the layout document, `normalizeLayout`. Used by the editor's save, by the
  AI's `create_dashboard` and `update_dashboard` operations, and when reading stored layouts.
- `packages/db/src/ids.ts` — `newId(kind)`. Read only.

The editor gives new sections and widgets temporary ids (`canvas.tsx:53-54`):

```ts
let tempCounter = 0;
const tempId = (p: "sec" | "wid") => `tmp-${p}-${Date.now().toString(36)}${(tempCounter++).toString(36)}`;
```

On save it drops them and points a widget at a new section by title (`canvas.tsx:122-137`):

```ts
      const input: LayoutInput = {
        schemaVersion: 1,
        // Temporary ids are dropped so the server assigns real ones.
        sections: draft.sections.map((s) => ({ ...(s.id.startsWith("tmp-") ? {} : { id: s.id }), title: s.title })),
        widgets: draft.widgets.map((w) => {
          const section = draft.sections.find((s) => s.id === w.sectionId)!;
          return {
            ...(w.id.startsWith("tmp-") ? {} : { id: w.id }),
            section: section.id.startsWith("tmp-") ? section.title : section.id,
```

The default title repeats after a deletion (`canvas.tsx:306`):

```ts
            onClick={() => setDraft((d) => ({ ...d, sections: [...d.sections, { id: tempId("sec"), title: `Section ${d.sections.length + 1}` }] }))}
```

The server accepts a client-supplied section id (`layout.ts:25-28`):

```ts
const sectionInput = z.object({
  id: z.string().startsWith("sec_").max(40).optional(),
  title: z.string().trim().min(1).max(80),
});
```

and registers only the first section per title, then resolves by id or by that title (`layout.ts:81-97`):

```ts
  parsed.data.sections.forEach((s, i) => {
    const section = { id: s.id ?? newId("section"), title: s.title };
    if (seenIds.has(section.id)) issues.push({ path: `sections.${i}.id`, message: "Duplicate section id" });
    seenIds.add(section.id);
    sections.push(section);
    sectionByKey.set(section.id, section);
    if (!sectionByKey.has(`title:${s.title.toLowerCase()}`)) sectionByKey.set(`title:${s.title.toLowerCase()}`, section);
  });
  ...
    const section = sectionByKey.get(w.section) ?? sectionByKey.get(`title:${w.section.toLowerCase()}`);
    if (!section) {
      issues.push({ path: `${path}.section`, message: `Unknown section "${w.section}"` });
      return;
    }
```

Facts checked during planning:

- `packages/db/src/ids.ts` imports only `customAlphabet` from `nanoid` (5.1.16, which ships a browser build:
  its `package.json` has a `"browser"` export). `newId("section")` returns `sec_` plus 16 characters, which the
  schema above accepts. `@command/db` exports the file as `@command/db/ids` (`packages/db/package.json`), and
  `apps/web` already transpiles `@command/db` (`apps/web/next.config.ts`, `transpilePackages`).
- `canvas.tsx` imports only **types** from `@command/core` today. No client component imports runtime code from
  `@command/core` or `@command/db`, so this plan adds the first such import. `pnpm build` is the check.
- Stored layouts are read back through `toLayoutInput`, which always refers to sections by id
  (`layout.ts:181-195`). So two stored sections with the same title already load correctly and must keep doing so.
- The AI's layout input may still refer to a section by title "when it's new in this same layout"
  (`layout.ts:32`). That path must keep working when the title is unambiguous.
- The repository rule is that ids come from `newId(kind)`.
- One server-side caller refers to sections by title and can produce a duplicate: the "Product overview"
  template in `packages/core/src/dashboards.ts` (`buildTemplateLayout`, about lines 164-200). It starts with a
  section titled "Health" and then adds one section per product, titled with the product's name, and points
  widgets at `section: p.name`:

  ```ts
  const sections = [...HEALTH_SECTION.sections, ...products.slice(0, 20).map((p) => ({ title: p.name }))];
  ...
      widgets.push({ section: p.name, type: "product-summary", config: { productId: p.id } });
  ```

  A product named "Health" therefore puts its widgets into the health section today. Once Step 2 refuses
  ambiguous titles, the same input would fail validation, and `createDashboard` falls back to an empty layout
  (`layout ?? EMPTY_LAYOUT`). So the template must refer to its sections by id in the same change (Step 3).

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Typecheck | `pnpm typecheck` | exit 0 |
| The new test file | `pnpm --filter @command/core exec vitest run test/layout-sections.test.ts` | all pass |
| All core tests | `pnpm test` | baseline plus the new tests, all pass |
| Production build | `pnpm build` | exit 0 (not re-run during planning) |

## Scope

**In scope**:

- `apps/web/src/components/dashboard/canvas.tsx` (the `tempId` helper, `save`, and the "Add section" button)
- `packages/core/src/layout.ts` (`normalizeLayout` only)
- `packages/core/src/dashboards.ts` (`buildTemplateLayout` and the `HEALTH_SECTION` constant only)
- `packages/core/test/layout-sections.test.ts` (create)

**Out of scope** (do NOT touch):

- Every other function in `dashboards.ts` (`getDashboard`, `saveDashboardLayout`, `createDashboard`): plans 013,
  016 and 017 own them.
- `parseStoredLayout` and `EMPTY_LAYOUT` in `layout.ts`: plan 017 owns them.
- Widget temporary ids. Widgets keep the `tmp-wid-` scheme and the server keeps assigning their ids.
- The "Move to section" control in `EditableWidget` (it sets `y: 1000`; a known, separate, minor issue).
- `packages/core/src/dashboards.ts`, `changesets/*`, and the MCP tool descriptions.
- Making duplicate section **titles** an error. Two sections may share a title; only an ambiguous *reference by
  title* is an error.

## Git workflow

- Branch `improve/006-new-section-keeps-its-widgets` from `improve/integration`, own worktree.
- One or two commits, one plain sentence each, for example
  `New dashboard sections get a real id, so their widgets stay with them`.
- Never push.

## Steps

### Step 1: Write the layout tests first

Create `packages/core/test/layout-sections.test.ts`. It is a pure test (no database rows), importing
`normalizeLayout` from `../src/index`. Use `markdown` widgets (`type: "markdown", config: { text: "a" }`), which
need no resource. Tests:

1. **"keeps a widget in the section its id names when two sections share a title"**: sections
   `[{ id: "sec_lsaaaaaaaaaaaaaa", title: "Health" }, { id: "sec_lsbbbbbbbbbbbbbb", title: "Health" }]`, one
   widget with `section: "sec_lsbbbbbbbbbbbbbb"`. Expect a layout whose widget has
   `sectionId === "sec_lsbbbbbbbbbbbbbb"` and no issues.
2. **"refuses a title that two sections share"**: the same two sections, one widget with `section: "Health"`.
   Expect `layout` to be undefined and one issue at `widgets.0.section` whose message contains
   `Two sections are titled "Health"`.
3. **"still resolves an unambiguous title, in any letter case"**: sections `[{ title: "Apps" }]`, a widget
   with `section: "apps"`. Expect a layout and the widget in that section.
4. **"reports an unknown section"**: a widget with `section: "Nope"` → the existing `Unknown section "Nope"`.
5. **"the product template keeps a product named Health apart from the health section"** (this one needs the
   database; model the setup on `packages/core/test/overview.test.ts`, id prefix `ls`): one user who owns one
   organization, one product in it named `Health`. Call
   `buildTemplateLayout(db, ctx, orgId, "products")`, pass the result to `normalizeLayout`, and expect a layout
   with two sections titled "Health" and the `product-summary` widget in the **second** one.

**Verify**: `pnpm --filter @command/core exec vitest run test/layout-sections.test.ts` → tests 2 and 5 fail
(today the widget lands in the first "Health"); tests 1, 3 and 4 pass.

### Step 2: Refuse an ambiguous title in `normalizeLayout`

In the sections loop, count sections per lower-cased title (a `Map<string, number>`), and keep registering the
first one under `title:<lowercased>` as today. In the widgets loop, when `w.section` did **not** match a section
id and the title's count is greater than 1, push

```ts
{ path: `${path}.section`, message: `Two sections are titled "${w.section}". Refer to the section by its id.` }
```

and `return` for that widget (the same early-return style as the "Unknown section" branch). Resolution by id is
unchanged, and so is resolution by a title only one section has.

**Verify**: tests 1 to 4 pass (test 5 now fails differently: `layout` is undefined). `pnpm test` → no test
outside the new file regresses.

### Step 3: Make the product template refer to sections by id

In `packages/core/src/dashboards.ts`, `buildTemplateLayout` (`newId` is already imported there): for the
"products" template give the health section and each product section an id from `newId("section")`, put that id
on the section (`{ id, title }`) and use it as each widget's `section`. Turn `HEALTH_SECTION` into a small
function that takes the section id, or build it inline. Leave the "blank" and "launcher" templates as they are:
each has exactly one section. Do not change titles, widget types, configs or limits.

**Verify**: all five tests pass. `pnpm test` → exit 0.

### Step 4: Give new sections a real id in the editor

In `canvas.tsx`:

- Add `import { newId } from "@command/db/ids";`.
- Narrow the temporary-id helper to widgets (`tempId = () => \`tmp-wid-…\``) and update its one remaining caller
  (the `onAdd` handler near the end of `DashboardCanvas`).
- "Add section" creates `{ id: newId("section"), title: nextSectionTitle(d.sections) }`, where
  `nextSectionTitle` returns the first of `Section 1`, `Section 2`, … that no existing section already has
  (compare case-insensitively after trimming). Put the helper next to `byPosition`.
- In `save`, sections always send their id (`sections: draft.sections.map((s) => ({ id: s.id, title: s.title }))`)
  and widgets always refer to their section by id (`section: w.sectionId`). Remove the title branch and the
  `draft.sections.find(...)` it needed. Update the comment: only widget ids are temporary now.

**Verify**: `pnpm typecheck` → exit 0.
`grep -n 'section.title : section.id\|tempId("sec")' apps/web/src/components/dashboard/canvas.tsx` → no match.

### Step 5: Build

**Verify**: `pnpm build` → exit 0. This proves the client bundle accepts the `@command/db/ids` import.

### Step 6: Full check

**Verify**: `pnpm typecheck && pnpm test` → exit 0.

## Test plan

- New: `packages/core/test/layout-sections.test.ts`, five tests (Step 1). Tests 2 and 5 are the regression tests
  for the server half; the editor half is covered by typecheck, the grep in Step 4 and the build.
- Existing tests that build layouts by title (`packages/core/test/core.test.ts`, `catalog-views.test.ts`) must
  still pass: their titles are unique within a layout. If one of them fails with the new "Two sections are titled" issue, see STOP conditions.

## Done criteria

- [ ] `pnpm typecheck` exits 0
- [ ] `pnpm test` exits 0, including 5 new tests in `layout-sections.test.ts`
- [ ] `pnpm build` exits 0
- [ ] `grep -n "Two sections are titled" packages/core/src/layout.ts` shows one match
- [ ] `grep -n 'tempId("sec")' apps/web/src/components/dashboard/canvas.tsx` shows no match
- [ ] `git status` shows only the four in-scope files (plus `plans/README.md`)
- [ ] `plans/README.md` status row updated

## STOP conditions

- `pnpm build` fails because of the `@command/db/ids` import in a client component (for example a module that
  cannot be bundled for the browser). Do not replace `newId` with a hand-written generator without reporting:
  the repository rule is that ids come from `newId`.
- An existing test, or any caller of `normalizeLayout` other than `buildTemplateLayout`, builds two sections
  with the same title and refers to them by title (`grep -rn "section:" packages/core/src apps/web/scripts`).
  Report which one; do not widen the scope yourself.
- `sectionInput` in `layout.ts` no longer accepts an `id` starting with `sec_`.

## Merge note

Plan 017 (wave 4) edits `parseStoredLayout` in `layout.ts` and the save path in `canvas.tsx`; plan 021 (wave 4)
also touches `canvas.tsx`. Plans 013, 016 and 017 edit other functions of `dashboards.ts`. This plan merges
first, in wave 1, in number order.

## Deploy notes

None.

## Maintenance notes

- A stored layout is never referred to by title, so dashboards that already hold two same-titled sections keep
  loading. Only new input that points at a shared title is refused.
- The AI sees the new message through a change set's validation report. If AI clients hit it often, add a
  sentence about ids to the layout help in `packages/mcp/src/index.ts` (not done here).
- Reviewers: check that `save` no longer contains any `startsWith("tmp-")` test for sections, and that a
  section added and then removed before saving leaves no orphan widgets (the existing "Remove section" handler
  already filters by `sectionId`).
