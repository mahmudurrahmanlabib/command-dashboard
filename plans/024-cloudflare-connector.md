# Plan 024: The Cloudflare connector discovers zones and domains

> **Executor instructions**: Read `plans/EXECUTOR.md` first. Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the next step. If anything in
> "STOP conditions" occurs, stop and report; do not improvise. When done, update this plan's row in
> `plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 4ed936b..HEAD -- packages/core/src/connectors.ts packages/core/src/connector-runtime.ts packages/core/src/rules.ts packages/core/src/admin.ts command.example.yaml command.demo.yaml`
> `packages/core/src/connector-runtime.ts` did not exist at `4ed936b`; plan 023 created it. Read it, and
> `connectors.ts`, as they are on your branch before anything else.

## Status

- **Priority**: P1
- **Effort**: M–L
- **Risk**: MED (first outbound calls to a provider with a stored credential; a wrong "nothing found" would mark real domains missing)
- **Depends on**: plans/023-*.md
- **Category**: direction
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

Plan 023 built the runtime that syncs a connection, with no provider behind it. This plan adds the first real
one. After it, a person who declares a Cloudflare account in `command.yaml` sees every zone of that account
arrive in Unassigned as a domain, with the account facts rules match on and, where Cloudflare is the
registrar, the date the registration expires. That is the first time Command shows real data and the first
time the "days until each domain expires" health question is answered from a source.

## Current state

- **The runtime (plan 023, read it on your branch).** `packages/core/src/connector-runtime.ts` exports
  `getConnector`, `registerConnector`, `unregisterConnector`, `runConnectionSync` and holds a `BUILT_IN` array
  of connectors that is empty until this plan. `packages/core/src/connectors.ts` exports the `Connector`
  interface, `DiscoveredResource`, `ConnectorError` and `syncConnection`. The rule the runtime enforces, and
  that this connector must respect: *a list is accepted only when `listResources` finished without throwing;
  anything the connection reported before and not now is marked `missing`.* So this connector **must throw**
  whenever it cannot be sure it saw every zone.
- **What a discovered resource carries** (`connectors.ts`):
  ```ts
  export type DiscoveredResource = {
    externalId: string; type: ResourceType; displayName: string; url?: string; description?: string;
    /** Provider facts, namespaced by provider, e.g. { docker: { host, labels } }. */
    metadata: Record<string, unknown>;
    /** When it lapses, if the provider knows: a domain's registration expiry, a certificate's notAfter. */
    expiresAt?: Date;
    hosting?: { provider?: string; region?: string };
  };
  ```
  `syncConnection` cleans every string (strips control characters, caps lengths) and stores `expiresAt` as
  given or `null`. A resource whose `expiresAt` is absent in one sync **loses** its stored expiry.
- **Rule facts** (`packages/core/src/rules.ts:15-21`): rules can match `cloudflare.accountId` and
  `cloudflare.accountName`. `readFact` reads `metadata.cloudflare.accountId` and requires a **string**. The
  metadata this connector writes must therefore be `{ cloudflare: { accountId: "<id>", accountName: "<name>", … } }`.
- **Health** (`packages/core/src/health.ts`, `getDomainExpiry`): lists resources of type `domain` with a
  non-null `expiresAt`, soonest first. ADR-0008: "Facts on the resource: `expires_at` (domains, certificates,
  subscriptions) … Connectors set them".
- **How the operator declares it** (`command.example.yaml:51-58`):
  ```yaml
  - id: cloudflare-main            # stable id
    provider: cloudflare
    name: Cloudflare (all zones)
    config:
      accountIds: ["your-cloudflare-account-id"]
    credentials:
      apiToken: ${CLOUDFLARE_API_TOKEN}   # Zone:Read and Registrar:Read are enough
  ```
  The Connections page already shows `accountIds` (`safeConnectionConfig` in `packages/core/src/admin.ts`).
- **The demo** (`command.demo.yaml`): `demo-cloudflare` has `config: { note: demo data, no credentials }` and no
  credentials. Once this connector is registered, the runtime will try that connection, find its settings do
  not fit, and show "Sync failing" on every demo instance. Step 6 deals with that.
- **An existing outbound fetch to copy the habits of**: `fetchWithLimit` in `apps/web/src/lib/icon-search.ts`
  (fixed host, `redirect: "error"`, `AbortSignal.timeout`, size cap). That file is in the web app; do not
  import it into core, write the equivalent.

**Decisions this work must stay consistent with** (quoted): ADR-0006, connectors "Report facts: existence,
status, stable external ids, provider metadata" and never "Decide which organization or product something
belongs to". CLAUDE.md: "Provider metadata is untrusted. Render it as text". Threat model T8: "Credentials are
never selected into API, MCP or UI payloads."

## What must be confirmed from Cloudflare's documentation before coding

Nothing below is verified. Each item is an assumption this plan's design rests on. Confirm every one against
Cloudflare's official API reference (developers.cloudflare.com, "API" and "Fundamentals → API"), then record
what you confirmed, with the page titles and the date, in `docs/connectors/cloudflare.md` (step 1).

1. The API base URL and version path, and that every call goes to the single host `api.cloudflare.com`.
2. How an API **token** is sent (assumed: an `Authorization: Bearer …` header) and the endpoint that verifies
   a token cheaply (for `validateConnection`).
3. The endpoint that lists zones, how to restrict it to one account id, its paging parameters, the maximum
   page size, and which response fields say whether more pages exist.
4. The response envelope: where the result array is, how success and errors are signalled, and the shape of
   an error entry.
5. On a zone: the fields for its id, name, status, paused flag, and its owning account's id and name.
6. The endpoint that lists an account's **registrar** domains, the field holding the registration expiry
   date and its format, and how the domain name there relates to a zone name.
7. The exact names of the read-only token permissions needed for items 3 and 6, as the dashboard's token
   screen words them (the example file says "Zone:Read and Registrar:Read").
8. What status and headers a rate-limited call returns (assumed: 429 with `Retry-After` in seconds) and the
   documented rate limit.
9. What status a token gets when it lacks permission for an account or for the registrar endpoint.

## Design

- **Module** `packages/core/src/connectors/cloudflare.ts`. No `index.ts` in that directory. Exports
  `createCloudflareConnector(deps?: { fetch?: typeof fetch; sleep?: (ms: number) => Promise<void> })` and
  `cloudflareConnector = createCloudflareConnector()`. Tests pass a fake `fetch`; nothing in tests touches the network.
- **Schemas.** `configSchema`: `accountIds` an array of 1-20 trimmed non-empty strings (max 64 each), plus the
  shared optional `hosting`, and unknown keys allowed (use Zod 4's loose object; confirm the function name in
  the installed Zod 4.6). `secretSchema`: `{ apiToken: string }` of at least 20 characters, strict.
- **Declared facts.** `provider: "cloudflare"`, `displayName: "Cloudflare"`, `resourceTypes: ["domain"]`,
  `supportsResourceFiltering: true`, `minSyncIntervalSeconds: 300`, `requiredPermissions`: the two names
  confirmed in item 7.
- **`listResources`.** For each account id, page through that account's zones until the documented "no more
  pages" signal, with a hard cap of 200 pages. Then make one best-effort pass over that account's registrar
  domains to build a map from domain name to expiry date. Yield one resource per zone:
  ```ts
  { externalId: zone.id, type: "domain", displayName: zone.name,
    metadata: { cloudflare: { accountId, accountName, zoneId: zone.id, zoneStatus: zone.status, paused: Boolean(zone.paused) } },
    expiresAt: expiryByName.get(zone.name.toLowerCase()) }
  ```
  No `url` (a zone name is not proof that a site answers there), no `hosting`, no `description`. Yield only
  after **all** accounts have been read, so a failure in the last account cannot leave a partial list.
- **Failures.** Every non-success response, a failed envelope, invalid JSON, a timeout, or the page cap being
  hit throws `ConnectorError` with an operator-safe sentence, for example
  `Cloudflare refused the token for account 1a2b… (403). Check the token's permissions.` Include Cloudflare's
  own error code and message only after trimming to 200 characters; it is provider text. Never include the token.
- **The registrar pass is best effort in exactly one way**: if the registrar call is refused for lack of
  permission (the status from item 9), continue without expiry dates. Any **other** registrar failure throws
  and fails the whole sync, because continuing would erase the expiry already stored on every domain.
- **HTTP habits.** A fixed base URL constant; `redirect: "error"`; `AbortSignal.any([signal, AbortSignal.timeout(20_000)])`
  per request; read the body through a reader and stop with an error past 5 MB; on a rate-limited response
  wait `Retry-After` seconds (at most 30) through the injected `sleep` and retry, at most 3 times per request,
  then throw.
- **`validateConnection`**: the token-verify call from item 2; returns `{ ok: false, error }` instead of throwing.

## Commands you will need

| Purpose | Command | Expected |
|---|---|---|
| Typecheck | `pnpm typecheck` | exit 0 |
| This plan's tests | `pnpm --filter @command/core exec vitest run test/cloudflare-connector.test.ts` | all pass |
| All tests | `pnpm test` | all pass |
| Build | `pnpm build` | exit 0 (not re-run during planning) |
| Config check | `pnpm command check` | not verified during planning; needs a local `command.yaml`, which you must not open. Skip it |

## Scope

**In scope**
- `packages/core/src/connectors/cloudflare.ts` (create)
- `packages/core/src/connector-runtime.ts` (add the connector to `BUILT_IN`: one import, one array entry)
- `packages/core/test/cloudflare-connector.test.ts` (create)
- `docs/connectors/cloudflare.md` (create)
- `command.example.yaml` (the Cloudflare comment only), `command.demo.yaml` (the `demo-cloudflare` entry only)
- `docs/deploy.md` (one link), `README.md` (tick the Cloudflare half of the connector checklist line)

**Out of scope**
- `packages/core/src/connectors.ts`, `syncConnection`, `rules.ts`, the runtime's logic.
- DNS records, certificates, Workers, Pages, tunnels: zones and registrar expiry only.
- Any new dependency. Use the platform `fetch`.
- `packages/db/`: no schema change.
- The Docker connector (plan 025) and uptime checks (plan 026).

## Git workflow

Branch `improve/024-cloudflare-connector` from `improve/integration`. One plain-sentence commit per green step
group, for example `The Cloudflare connector lists an account's zones as domains`. Never push.

## Steps

### Step 1: Confirm the API and write it down

Work through the nine items above. Create `docs/connectors/cloudflare.md` with two sections:
`## For operators` (create a token with the two read-only permissions, restricted to the accounts you list;
add the connection to `command.yaml` as in `command.example.yaml`; restart; press "Sync now"; what "Sync
failing" messages mean) and `## API notes` (one short paragraph per confirmed item: endpoint path, fields
used, the page it came from, the date). If you cannot reach the documentation, stop.

**Verify**: `grep -c "^## " docs/connectors/cloudflare.md` → 2, and the file has nine numbered API notes.

### Step 2: The connector

Write `packages/core/src/connectors/cloudflare.ts` to the design. Keep the HTTP helper private to the file.
Type the response shapes you use as narrow local types and validate them with small Zod schemas before use;
a response that does not match throws `ConnectorError("Cloudflare returned an unexpected response")`.

**Verify**: `pnpm typecheck` → exit 0; `grep -n "api.cloudflare.com" packages/core/src/connectors/cloudflare.ts`
shows exactly one line (the base URL constant).

### Step 3: Tests with a fake `fetch`

Create `packages/core/test/cloudflare-connector.test.ts`. Build fixtures by hand from the shapes you recorded
in step 1 (obviously fake ids such as `"zone-cf-0001"`, account `"acct-cf-a"`, token
`"cf-fake-token-000000000000"`). The fake `fetch` routes on URL and records the calls. Cases are in the test
plan. For the database cases use id prefix `cf` and follow `packages/core/test/sync.test.ts`; register the
connector with the fake `fetch` through `registerConnector`, and `unregisterConnector("cloudflare")` in `afterAll`.

**Verify**: `pnpm --filter @command/core exec vitest run test/cloudflare-connector.test.ts` → all pass.

### Step 4: Register it

In `connector-runtime.ts`, import `cloudflareConnector` and add it to `BUILT_IN`.

**Verify**: `pnpm typecheck && pnpm test` → all pass, including plan 023's `connector-runtime.test.ts`
unchanged (its fake uses provider `"docker"`).

### Step 5: The example file

In `command.example.yaml`, replace the trailing comment on the `apiToken` line with the two permission names
you confirmed, and add one comment line above `accountIds`: `# Only zones in these accounts are synced.`

**Verify**: `grep -n "accountIds" command.example.yaml` still shows the example line, and every added or
changed line in `git diff command.example.yaml` is a comment or ends in one (only `#` text changed).

### Step 6: The demo connection

In `command.demo.yaml`, add `enabled: false` to the `demo-cloudflare` entry with the comment
`# demo data: there is no real account to sync`. Do not add fake account ids or a fake token. The demo's
resources stay (nothing syncs a disabled connection), and the Connections page shows it as "Off".

**Verify**: `grep -n -A5 "id: demo-cloudflare" command.demo.yaml` shows `enabled: false`; `pnpm test` → all pass.

### Step 7: Pointers

`docs/deploy.md`: under the `command.yaml` section add one line linking `docs/connectors/cloudflare.md`.
`README.md`: in "Phase 0 status", change the unticked connectors line so Cloudflare is done and Docker and the
uptime checker remain.

**Verify**: `grep -n "connectors/cloudflare.md" docs/deploy.md` → one line. `pnpm build` → exit 0.

## Test plan

In `packages/core/test/cloudflare-connector.test.ts`:

- two pages of zones for one account yield every zone once, with `externalId` the zone id and `displayName` the zone name
- two accounts are both listed; a zone from an account not in `accountIds` is never requested
- every request goes to the fixed host, carries the token only in the auth header, and uses `redirect: "error"`
- metadata has string `cloudflare.accountId` and `cloudflare.accountName`, and `readFact` (from `rules.ts`) returns them
- a zone whose name appears in the registrar list gets that `expiresAt`; a zone not in the list has none
- the registrar call refused for lack of permission still yields every zone, without expiry
- the registrar call failing with a server error throws `ConnectorError` and yields nothing
- a failing **second** zones page throws and yields nothing (no partial list)
- a rate-limited response is retried after the stated wait (assert the injected `sleep` argument) and gives up after 3 tries
- a response larger than the cap, invalid JSON, and an unexpected shape each throw `ConnectorError`
- no error message contains the token
- settings without `accountIds` fail `configSchema`; a config with an extra `hosting` key passes
- through `runConnectionSync` on the test database: a rule with `cloudflare.accountId equals "acct-cf-a"`
  places the synced zone in its organization, and a failing fetch records `lastError` and marks nothing missing

## Done criteria

- [ ] `pnpm typecheck` exits 0
- [ ] `pnpm test` exits 0, including at least 13 new tests in `cloudflare-connector.test.ts`
- [ ] `pnpm build` exits 0
- [ ] `docs/connectors/cloudflare.md` exists with both sections and nine API notes
- [ ] `grep -rn "fetch(" packages/core/test/cloudflare-connector.test.ts | grep -v "fake\|deps"` shows no real network call
- [ ] `git diff 4ed936b..HEAD --stat -- apps/web/package.json packages/core/package.json` shows no new dependency from this branch
- [ ] `git status --short packages/db` is empty
- [ ] `plans/README.md` row updated

## STOP conditions

- `registerConnector` or the `BUILT_IN` array is absent from `connector-runtime.ts` (plan 023 is not merged).
- Cloudflare's documentation cannot be reached, or any of the nine items cannot be confirmed from an official page.
- The documented API differs from this plan's assumptions in a way that changes the design, for example:
  zones cannot be filtered by account, the registrar list cannot be matched to zones by name, or a token
  cannot be verified without a write permission.
- Listing zones turns out to need a permission broader than read-only.
- Making the tests pass appears to need a real network call or a real token.

## Merge note

Wave 5. 024 adds one entry to the `BUILT_IN` array in `connector-runtime.ts`. Plan 025 does not register its
prototype, so the two do not conflict; merge in number order.

## Deploy notes

1. In Cloudflare, create an API token with the two read-only permissions named in
   `docs/connectors/cloudflare.md`, limited to the accounts you will list.
2. Put the token in `.env` (for example `CLOUDFLARE_API_TOKEN=…`) and add the connection to `command.yaml` as
   in `command.example.yaml`.
3. Restart Command. Open Connections and press "Sync now". Zones arrive in Unassigned.
4. Demo instances: `demo-cloudflare` now shows as "Off". That is intended.

## Maintenance notes

- The first review question for any change here: can this path yield a list after a failed or partial read?
  If yes, it can mark real domains missing.
- Expiry comes only from Cloudflare Registrar. Domains registered elsewhere need an RDAP lookup; that belongs
  with plan 026's checker and its safe fetcher, not here.
- If Cloudflare changes a field this connector validates, syncs fail loudly with "unexpected response" and
  nothing is lost. Update the local schema and the API notes together.
- Deferred: DNS records and certificates as resources; an `accountIds`-less mode that discovers accounts.
