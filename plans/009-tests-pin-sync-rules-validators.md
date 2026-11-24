# Plan 009: Tests pin the sync engine, rules, validators and dashboard isolation, in any file order

> **Executor instructions**: Read `plans/EXECUTOR.md` first. Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the next step. If anything in "STOP
> conditions" occurs, stop and report; do not improvise. When done, update this plan's row in `plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 4ed936b..HEAD -- packages/core/src/connectors.ts packages/core/src/rules.ts packages/core/src/layout.ts packages/core/src/logos.ts packages/core/src/crypto.ts packages/core/src/audit.ts packages/core/src/dashboards.ts packages/core/src/catalog.ts packages/core/test`
> If a `src` file changed, re-read it before writing the tests for it: this plan pins behavior **as the code is
> when you run it**, and the "Current state" notes describe commit `4ed936b`.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: LOW (tests only)
- **Depends on**: none
- **Category**: tests
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

The sync engine, the rule matcher, the layout validator, the logo check, credential encryption and audit
redaction are the places a refactor most easily weakens a promise without any test failing. Today the sync
engine has two tests, rules have one, and the validators are only used to build fixtures. A real connector
(plan 023) will feed `syncConnection` for the first time, and one of its behaviors is sharp: an empty discovery
marks every resource of the connection as missing. This plan writes characterization tests that state what the
code does today, so later plans change behavior on purpose and visibly. It also fixes the one existing test that
only passes when the files happen to run in a lucky order.

## Current state

All paths under `packages/core/`. These are **characterization tests**: assert what the code does at the time
you write them. Line numbers are from commit `4ed936b`; match by content if they moved.

- `src/connectors.ts:95-170` `syncConnection(db, connectionId, discovered)`.
  - Unknown connection: `throw new Error(\`Connection ${connectionId} not found\`)` (a plain `Error`).
  - The "missing" update at lines 144–154 has no external-id filter when nothing was discovered:
    `seen.size ? notInArray(schema.resource.externalId, [...seen.keys()]) : undefined`. So `syncConnection(db,
    id, [])` marks **every active resource of that connection missing**, sets `lastSyncAt`, clears `lastError`.
  - Cleaning (lines 58–91): control characters stripped; `displayName` cut to 120 characters and replaced by the
    external id when empty; text cut to 500; metadata strings cut to 1000, arrays to 100 items, objects to 200
    keys, nesting deeper than 5 dropped; URLs kept only when `http:` or `https:`.
  - `expiresAt` is stored only when it is a valid date (line 124); `hostingProvider`/`hostingRegion` come from
    the discovered item, else from the connection's `config.hosting` (lines 115, 125–126).
- `src/rules.ts`. `ruleMatches(match, resource)` (lines 69–77) is pure: same connection, optional
  `resourceType`, and **every** condition must hold; `equals` compares strings, `in` is
  `c.value.includes(actual)`; a fact that is missing or not a string never matches. `conditions` defaults to
  `[]`, so a rule with no conditions matches every resource of its connection. `runRules` (line 100) loads
  enabled rules ordered by `priority` ascending then `createdAt`, and the first matching rule wins.
- `src/layout.ts`. `normalizeLayout` (lines 69–141) returns `{ issues }` without a layout when anything is
  wrong. Issue messages: `"Duplicate section id"`, `Unknown section "…"`, `…needs a resourceId`,
  `…doesn't take a resourceId`, `"Duplicate widget id"`, `"Widget extends past the 12-column grid"`,
  `Smaller than the minimum size WxH`, plus the widget's own config schema messages under
  `widgets.N.config.…`. Sizes above the widget's maximum are clamped, not reported. Widgets without a position
  are auto-placed left to right on new rows. `parseStoredLayout` (lines 198–207) returns `EMPTY_LAYOUT` for
  `null`, for a value without `sections`/`widgets` arrays, and for a stored layout that fails validation.
  Widget facts you need: `app-link` requires `resourceId`, min size 2x2, max 6x4, default 3x2, strict config
  `{ label? }`; `clock` takes no resource. Read `src/widgets.ts` for the rest.
- `src/logos.ts:25-47`. `sniffImageType` recognizes PNG, JPEG, WebP by magic bytes and SVG by a leading
  `<svg` (after an optional byte-order mark, XML declaration, comments and doctype). `validateLogo` rejects an
  empty file, more than 1,000,000 bytes, an unknown type, and an SVG matching the blocklist pattern on line 25.
  Existing `test/logos.test.ts:47-52` covers only a script element and one event-handler attribute.
- `src/crypto.ts`. `encryptSecret(plaintext, boundTo)` returns `{ ciphertext: "iv.tag.body" (base64url),
  keyVersion: 1 }`; `decryptSecret(ciphertext, keyVersion, boundTo)`. Errors: key unset → message contains
  `COMMAND_ENCRYPTION_KEY is not set`; decoded key not 32 bytes → `must be 32 bytes`; other version → `Unknown
  encryption key version`; fewer than three parts → `Malformed ciphertext`. A wrong `boundTo` or any changed
  byte makes `decipher.final()` throw. The only existing test is one round trip
  (`test/config-health.test.ts:124`; that file sets the key at line 60 with
  `process.env.COMMAND_ENCRYPTION_KEY ??= randomBytes(32).toString("base64")`).
- `src/audit.ts:15-31` `redact(value)`: any key matching `secret|token|password|credential|apikey|api_key|
  authorization` (case-insensitive) becomes `"[redacted]"` at any depth; arrays are cut to 50; strings over 500
  characters are cut and end with `…`; nesting deeper than 6 becomes `"[truncated]"`. No test exists.
- `src/dashboards.ts`: `listDashboards` (11–27), `getDashboard` (38–90), `saveDashboardLayout` (97–139),
  `listDashboardVersions` (246–260). A dashboard the caller cannot read throws `not_found`. `getDashboard` loads
  widget resources through `getResourcesByIds` (filtered by visibility) and products through
  `listProducts(db, ctx, row.organizationId)`. No test asks for another organization's dashboard.
- `src/catalog.ts`: `listProducts` (102), `getProduct` (123), `createResource` (146), `createProduct` (181).
  `ctx.assert(permission, orgId)` throws `not_found` ("Organization not found") for a non-member and
  `forbidden` for a member whose role lacks the permission (`src/authz.ts`, `assert`).
- **The order-dependent test.** `test/core.test.ts:113-118`:

  ```ts
  const admin = await searchResources(db, await ctxFor(ui(ids.admin, true)), { unassigned: true });
  expect(admin.total).toBe(3);
  ```

  An instance admin sees the Unassigned resources of every ownerless connection in the database, and
  `test/overview.test.ts` and `test/sync.test.ts` create some. During planning,
  `pnpm --filter @command/core exec vitest run --sequence.shuffle.files --sequence.seed=1` (and `=2`) failed
  with exactly this one failure, `expected 5 to be 3`; seeds 3 and 4 passed. A second fragile read is
  `test/core.test.ts:251-253`, which takes `rows[0]` from an unordered query over all AI-made assignments.

## Commands you will need

| Purpose | Command | Expected |
|---|---|---|
| One file | `pnpm --filter @command/core exec vitest run test/<file>.test.ts` | all pass |
| All tests | `pnpm test` | 9 files and 69 tests at baseline, plus yours |
| Shuffled file order | `pnpm --filter @command/core exec vitest run --sequence.shuffle.files --sequence.seed=<n>` | run during planning; seeds 1 and 2 fail at baseline |
| Typecheck | `pnpm typecheck` | exit 0 |

## Scope

**In scope**:
- Create in `packages/core/test/`: `sync-edges.test.ts`, `rules-matching.test.ts`, `layout-validation.test.ts`,
  `logo-validation.test.ts`, `crypto-redact.test.ts`, `dashboard-catalog-isolation.test.ts`
- Edit `packages/core/test/core.test.ts`: only the two assertions named in step 1
- `plans/README.md` (your status row only)

**Out of scope**:
- Everything under `packages/*/src` and `apps/`. If a test shows a defect, you report it; you do not fix it.
- `packages/core/test/setup.ts` (plan 001 owns it) and the other existing test files.
- Tests of change sets, `organize.ts`, `home.ts`, health: they have coverage, and plans 005 and 012 add their own.

## Git workflow

- Branch `improve/009-tests-pin-sync-rules-validators` from `improve/integration`.
- One commit per new test file. Message is one plain sentence, e.g.
  `Tests pin what a sync does with an empty discovery and with oversized metadata`.
- Do not push.

## Steps

### Step 1: Make `core.test.ts` independent of file order

Two edits, nothing else in that file:

1. Lines 116–117: ask for `{ unassigned: true, limit: 200 }` and assert on the caller's own connection:
   the ids of `admin.items.filter((r) => r.connectionId === ids.conn)`, sorted, equal
   `[ids.un1, ids.un2, ids.un3]` sorted. Keep the `alice.total` assertion above it.
2. Lines 251–253: add `eq(schema.auditEvent.targetId, ids.un1)` to the `where`, keep `length > 0`, and assert
   that **every** row has `actorClientId === "client_test"` and `via === "mcp"` instead of reading `rows[0]`.

**Verify**: the shuffled command with seeds 1, 2, 3, 4 and 5 → 9 files, 69 tests pass every time.

### Step 2: `sync-edges.test.ts` (id prefix `se`)

Seed one organization, two ownerless connections (one with `config: { hosting: { provider: "hetzner", region:
"fsn1" } }`), in `beforeAll`. Tests, each on its own connection or its own external ids:

- an empty discovery marks every active resource of that connection `missing`, deletes none, and leaves another
  connection's resources untouched; the result's `missing` equals the number that were active
- a resource marked missing comes back `active` with the same id when rediscovered (`restored: 1`)
- an unknown connection id rejects with an error whose message contains `not found`, and writes nothing
- metadata nested deeper than five levels loses the deep part; an array of 150 keeps 100; an object with 250
  keys keeps 200; a 1,500-character string is cut to 1,000
- a 200-character display name is stored cut to 120; an empty display name is stored as the external id
- an invalid `expiresAt` (`new Date("nope")`) is stored as `null`; a valid one is stored
- with no `hosting` on the item, the connection's `config.hosting` is stored; an item's own `hosting` wins
- a sync never changes `organizationId`, `productId` or `assignedVia` of a resource someone already assigned

**Verify**: `pnpm --filter @command/core exec vitest run test/sync-edges.test.ts` → all pass.

### Step 3: `rules-matching.test.ts` (id prefix `rm`)

Pure tests on `ruleMatches` and `readFact` (no database): `equals`, `in` with one matching value, `in` with
none, two conditions where one fails, `resourceType` mismatch, another connection, a missing fact, a non-string
fact, a Docker label whose name contains dots (`docker.labels.com.command.product`), and a rule with no
conditions matching any resource of its connection. `ruleMatchSchema` rejects an unknown fact, an extra key,
more than 10 conditions, and an `in` list of 51 values.

Database tests on `runRules` (each on its own connection, called with `{ connectionId }` so other files' rules
and resources are not touched): two rules match one resource and the lower `priority` number wins; a rule with
`enabled: false` assigns nothing; a rule with no conditions assigns every unassigned resource of its connection
and none from another; `ruleIds` limits the run to the named rules; the returned `assigned` equals the number
of rows whose `assignedVia` became `"rule"`; an audit row `resource.assigned_by_rule` exists per assignment.

**Verify**: `pnpm --filter @command/core exec vitest run test/rules-matching.test.ts` → all pass.

### Step 4: `layout-validation.test.ts` (no database)

One `it` per issue message listed in "Current state", each asserting `layout` is undefined and the issue's
`path` and `message`. Then the non-error behavior: a size above the maximum is clamped with no issue; widgets
without positions are placed left to right and wrap to a new row at 12 columns; a widget may name its section
by title, case-insensitively, **when that title is unique**; ids are generated with `sec_` and `wid_` prefixes;
`toLayoutInput(layout)` fed back into `normalizeLayout` returns the same ids and positions;
`layoutReferences` returns the resource and product ids in configs.

`parseStoredLayout`: `null`, `{}` and `{ sections: [] }` return `EMPTY_LAYOUT`; a valid stored layout returns
the same sections and widgets. In a **separate** `it` named "today a stored layout with one invalid widget
reads as empty (plan 017 changes this)", assert that a stored layout with one valid and one invalid widget
returns `EMPTY_LAYOUT`.

Do **not** assert which section a widget lands in when two sections share a title: plan 006 changes that.

**Verify**: `pnpm --filter @command/core exec vitest run test/layout-validation.test.ts` → all pass.

### Step 5: `logo-validation.test.ts` (no database)

A table (`it.each`) of small SVG documents you write, one per category, each row stating `accept` or `reject`
as `validateLogo` behaves when you run it. Use inert placeholder content (a harmless function name, the host
`example.test`). Categories that the pattern on `src/logos.ts:25` rejects today: a script element in any letter
case; a `foreignObject`, `iframe`, `embed` or `object` element; an attribute whose name starts with `on` after
whitespace; the literal text of a script-scheme URL anywhere in the file. Categories to record as they behave
(the pattern does not look for them, so expect `accept`): an external reference through `<use>` or `<image>`;
a CSS `url()` in a `style` attribute; animation elements (`<animate>`, `<set>`); a link whose scheme is written
with character references instead of literal letters; a `data:` URL in a link. Put this comment above the
table: these accepted rows are known gaps of a text pattern; the sandboxing `Content-Security-Policy` on
`/api/media/[id]` and `<img>`-only rendering are what make them harmless, so they must stay.

Also: a byte-order mark, XML declaration, comment and doctype before `<svg` still sniff as SVG; an empty buffer,
1,000,001 bytes and plain text each throw the message the code gives.

**Verify**: `pnpm --filter @command/core exec vitest run test/logo-validation.test.ts` → all pass.

### Step 6: `crypto-redact.test.ts` (no database)

Set a random 32-byte base64 key in `beforeAll` and restore the previous value in `afterAll`. Tests: round trip;
two encryptions of the same text differ; decrypting with another `boundTo` throws; changing one character of
the body part throws; changing the tag part throws; two-part text throws `Malformed ciphertext`; key version 2
throws; with the variable deleted, `encryptSecret` throws `is not set`; with a 16-byte key it throws `must be
32 bytes`. Restore the key inside `try/finally` in those two tests. `redact`: every key family in the pattern,
in upper and lower case, nested inside arrays and objects; a non-secret key passes through; 60 array items
become 50; a 600-character string becomes 500 plus `…`; an object nested 8 deep ends in `"[truncated]"`.

**Verify**: `pnpm --filter @command/core exec vitest run test/crypto-redact.test.ts` → all pass.

### Step 7: `dashboard-catalog-isolation.test.ts` (id prefix `di`)

Seed organizations A and B; `owner` in A, `editor` in A, `member` in A, `outsider` in B only; a product and a
resource in each; a dashboard in A whose layout (built with `normalizeLayout`, then inserted directly) holds an
`app-link` for A's resource; and a second dashboard in A inserted directly with a layout that names **B's**
resource id and B's product id (this bypasses validation on purpose). Tests:

- the outsider gets `not_found` from `getDashboard`, `listDashboardVersions` and `saveDashboardLayout` for A's
  dashboard; `listDashboards(db, outsider)` and `listDashboards(db, outsider, A)` do not contain it
- an A member opening the second dashboard gets `data.resources` without B's resource and `data.products`
  without B's product
- an A editor saving a layout that names B's resource is refused with `invalid`
- `listProducts(db, outsider, A)` is empty and `getProduct(db, outsider, A's product)` is `not_found`
- `createProduct` and `createResource` into A by the outsider reject with `not_found` and insert no row; by an A
  `member` reject with `forbidden`; `createResource` in A with B's product id rejects with `not_found`

**Verify**: `pnpm --filter @command/core exec vitest run test/dashboard-catalog-isolation.test.ts` → all pass.

## Test plan

The steps are the test plan. Structure every database file like `test/overview.test.ts`: `createDb(TEST_DB_URL)`
in `beforeAll`, fixed ids with the file's prefix, a `ui(userId, isInstanceAdmin?)` helper, `pool.end()` in
`afterAll`. Filter every query by your own ids; never assert a count over a whole table.

## Done criteria

- [ ] `pnpm test` exits 0 with 15 files (9 existing + 6 new)
- [ ] The shuffled command passes with seeds 1, 2, 3, 4 and 5
- [ ] `git diff --stat improve/integration...HEAD -- packages/core/src apps packages/mcp packages/db` is empty
- [ ] `git diff improve/integration...HEAD -- packages/core/test/core.test.ts` touches only the two assertions
- [ ] `pnpm typecheck` exits 0
- [ ] `plans/README.md` row for 009 is `DONE`

## STOP conditions

- A test in step 7 shows data crossing organizations (B's resource or product visible to an A member, or the
  outsider reading anything of A). That is a real defect: stop and report the exact call and result.
- `syncConnection` with an empty list deletes rows, or touches another connection's resources.
- Decryption succeeds with a wrong `boundTo` or a changed byte.
- A behavior differs from "Current state" and the drift check shows the `src` file is unchanged. Report it; do
  not bend the test until it passes.
- You find yourself needing to edit a file under `src` to make a test possible.

## Deploy notes

None.

## Maintenance notes

Assertions later plans are expected to change, on purpose:
- **Plan 005** makes a rule run count and audit only assignments that really happened. The uncontended
  `assigned` counts here stay true.
- **Plan 006** changes how a widget in a new section finds its section. This plan asserts title lookup only
  for unique titles.
- **Plan 017** replaces "a stored layout with one invalid widget reads as empty". It updates that one `it`.
- **Plan 023** builds the connector runtime. The empty-discovery test documents why a connector that fails
  must raise an error instead of returning an empty list; if 023 adds a guard in `syncConnection`, it updates
  that test.
- If the logo check is ever replaced by a parser (deferred in `plans/README.md`), the accepted rows in
  `logo-validation.test.ts` are the list of cases it should start rejecting.
