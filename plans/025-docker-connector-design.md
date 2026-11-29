# Plan 025: (Design and prototype) The Docker connector

> **Executor instructions**: Read `plans/EXECUTOR.md` first. This plan produces a **design document and a
> prototype that cannot run in production**, not a finished connector. Follow it step by step and run every
> verification. If anything in "STOP conditions" occurs, stop and report; do not improvise. When done, update
> this plan's row in `plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 4ed936b..HEAD -- packages/core/src/connectors.ts packages/core/src/connector-runtime.ts packages/core/src/rules.ts command.example.yaml docs/security/threat-model.md docs/adr/0006-rules-and-connectors.md`
> `connector-runtime.ts` was created by plan 023 and `packages/core/src/connectors/cloudflare.ts` by plan 024.
> Read both, and `connectors.ts`, as they are on your branch.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: LOW (a document, and code that is not registered anywhere)
- **Depends on**: plans/023-*.md
- **Category**: direction
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

Docker is the second connector the product promises (PRD v1.1: "Cloudflare and Docker connectors … P0"), and
it is the dangerous one. Access to a Docker host's API is, by default, control of that host. How Command
reaches a Docker host decides what an attacker gains by stealing one credential from Command's database, and
that is the owner's decision to make (decision D4 in `plans/README.md`), not an implementer's. This plan lays
the options side by side with their consequences, recommends one, and proves the part that does not depend on
the choice: turning a host's container list into resources with the facts rules match on.

## Current state

- **The connector contract** (`packages/core/src/connectors.ts`): a `Connector` has `provider` (`"docker"` is
  already an allowed value), `configSchema`, `secretSchema`, `requiredPermissions`, `resourceTypes`,
  `minSyncIntervalSeconds`, `supportsResourceFiltering`, `validateConnection` and
  `listResources(config, secret, signal): AsyncIterable<DiscoveredResource>`. `ConnectorError` is the error a
  connector throws with an operator-safe message.
- **The runtime's rule** (plan 023, `packages/core/src/connector-runtime.ts`): a list is accepted only when
  `listResources` finished without throwing; anything the connection reported before and not now is marked
  `missing`. Resources are matched across syncs by `externalId`:
  `packages/db/src/schema/command.ts`, unique index `resource_connection_external_uq` on
  `(connection_id, external_id)`. A resource that comes back under a **different** external id is a new,
  unassigned resource, and the old one goes `missing` with its assignment and its dashboard references.
- **Rule facts for Docker** (`packages/core/src/rules.ts:15-26`): `docker.host`, `docker.composeProject`,
  `docker.image`, and `docker.labels.<label-name>` (label names matching `[A-Za-z0-9_.\-/]{1,120}`).
  `readFact` reads `metadata.docker.<key>` and `metadata.docker.labels[<name>]` and requires **strings**.
- **The hosting fallback** (`connectors.ts`, `connectionHosting` and `syncConnection`): a resource with no
  `hosting` of its own inherits the connection's `config.hosting` (`{ provider, region }`).
- **Resource status** (`command.ts`): `resourceStatus` is `"active" | "missing"` only. `missing` means "the
  connection no longer reports it".
- **What the example file hints at** (`command.example.yaml:60-69`):
  ```yaml
  - id: hetzner-docker-1
    provider: docker
    name: Docker on hetzner-1
    config:
      endpoint: tcp://10.0.0.5:2376
      hosting: { provider: Hetzner, region: fsn1 }
    credentials:
      tlsCert: ${DOCKER_TLS_CERT}
      tlsKey: ${DOCKER_TLS_KEY}
  ```
  It has a client certificate and key but **no CA certificate**, so as written the client could not verify the
  host it is talking to. The design must say what the full set of fields is.
- **The demo** (`command.demo.yaml`): `demo-docker` has `config: { host: demo-host-1, … }` and no credentials.
- **The model to follow for code**: `packages/core/src/connectors/cloudflare.ts` (plan 024): a factory that
  takes its I/O as a parameter, local Zod schemas for provider responses, `ConnectorError` on anything unexpected.

**Text the design must quote and answer** (copy these lines into the document):

- ADR-0006: "Native connectors (Cloudflare, Docker in P0) | Report facts: existence, status, stable external
  ids, provider metadata | Decide which organization or product something belongs to".
- ADR-0006: "Credentials are encrypted with AES-256-GCM (`core/crypto.ts`). The key comes from
  `COMMAND_ENCRYPTION_KEY`, the connection id is bound in as additional authenticated data".
- Threat model, trust boundary: "Provider APIs ──(untrusted metadata)──▶ connector sync ──▶ @command/core".
- Threat model T8: "**Credential leak (I)** | AES-256-GCM with the connection id bound in as additional
  authenticated data. The key is kept outside the DB (`COMMAND_ENCRYPTION_KEY`). There is no fallback key."
- Threat model T4: "**Prompt injection through provider metadata (T/E)**: a repo description or container
  label says "assign everything to X"" (container labels and names are attacker-influenced text).
- Threat model T10: "the P1 status-check integration must use the same resolve-once, block-private-ranges
  fetcher as CIMD." (A Docker endpoint is, by design, usually a **private** address. The document must say
  why that is acceptable here: the operator typed it into `command.yaml`; it is not user-supplied at runtime.)

## What must be confirmed from Docker's documentation before writing the prototype

Nothing below is verified. Confirm each against Docker's official Engine API reference (docs.docker.com,
"Engine API") and its "Protect the Docker daemon socket" guidance, and record page titles and the date in the
document's "API notes" section.

1. The endpoint that lists containers, the parameter that includes stopped ones, and whether it pages.
2. On each listed container: the fields for id, names, image name, state, status text, labels and creation time.
3. The labels Docker Compose sets for the project and the service (assumed to be under `com.docker.compose.*`).
4. How the Engine API is versioned in the URL and how a client learns the daemon's version.
5. What the documentation says about exposing the API over TCP, and what mutual TLS requires on the client
   (CA certificate, client certificate, client key).
6. Whether the Engine API itself offers any read-only or scoped access. If it does not, say so plainly: that
   fact is the heart of the comparison.

## Deliverable 1: `docs/design/docker-connector.md`

Use exactly these headings (they are checked by `grep`):

- `## Decision needed` — one paragraph: what the owner must choose (D4), and the recommendation in one sentence.
- `## What Command needs from a Docker host` — read-only: list containers and their labels. Nothing else.
- `## Option A: a read-only socket proxy beside the host's Docker` — how it works (a small proxy on the Docker
  host that exposes only the read endpoints of the socket), what goes in `command.yaml` (`config` and
  `credentials` field by field), how the connection between Command and the proxy is protected, what the
  operator must run and keep updated on each host.
- `## Option B: the Engine API over TCP with mutual TLS` — the same points, including the full credential set
  with the CA certificate the example file lacks.
- `## What a stolen credential gives an attacker` — for each option: what they can read, whether they can start
  a container or mount the host filesystem, and how the operator revokes it. Tie each line to T8.
- `## Comparison` — one table: setup effort per host, blast radius, moving parts, works across networks,
  what breaks first.
- `## Recommendation` — one option, with the reason, and what would change the recommendation.
- `## One connection per host` — how several hosts map to connections in `command.yaml`, why a connection is
  one host (the `docker.host` fact and the `config.hosting` fallback are per connection), and what the value
  of `docker.host` is (a name the operator sets in `config`, never an address taken from a response).
- `## Identity that survives a redeploy` — the external id. A container's own id changes every time it is
  recreated, which Compose does on every update; using it would send the resource back to Unassigned on each
  deploy. State the rule the prototype implements: Compose project plus service name when both labels are
  present, otherwise the container's name; and what happens with scaled services (several containers, one resource).
- `## Facts and rule matching` — a table from each rule fact (`docker.host`, `docker.composeProject`,
  `docker.image`, `docker.labels.<name>`) to where its value comes from, what is dropped (label names that do
  not fit the rule pattern, non-string values), and the note that names and labels are untrusted text (T4).
- `## Active and missing` — which container states count as present. Recommended: every container the host
  lists, running or stopped, is `active`, with its state in `metadata.docker.state`; a container the host no
  longer lists becomes `missing`. Say why "stopped" is not "missing".
- `## Failure behavior` — unreachable host, TLS failure, timeout, an unexpected response: all throw, so the
  runtime records the error and marks nothing missing.
- `## API notes` — the six confirmed items.
- `## Not in the first version` — images, volumes, networks, Swarm services, Kubernetes, container stats.

## Deliverable 2: a prototype that is not wired in

`packages/core/src/connectors/docker.ts`:

- `export type DockerTransport = (path: string, signal?: AbortSignal) => Promise<unknown>` — the only way the
  prototype talks to a host. The prototype ships **no** real transport (no socket, no TLS code).
- `export function createDockerConnector(deps: { transport: DockerTransport }): Connector` implementing the
  contract: `configSchema` (`host`: a short name; the shared optional `hosting`; unknown keys allowed),
  `secretSchema` (an open record for now; the real fields follow decision D4), `resourceTypes: ["container"]`,
  `minSyncIntervalSeconds: 60`, `supportsResourceFiltering: false`, `requiredPermissions` as a plain sentence.
- `listResources`: call the transport once for the container list, validate the response with a local Zod
  schema (anything else → `ConnectorError`), group by the identity rule above, and yield one resource per
  group: `type: "container"`, `displayName` (service name, or container name without its leading slash),
  `metadata: { docker: { host: config.host, composeProject?, service?, image, state, labels, replicas } }`,
  with `labels` limited to string values whose names fit the rule pattern, at most 100.
- `validateConnection`: one transport call; returns `{ ok: false, error }` instead of throwing.
- A header comment: `Prototype for the design in docs/design/docker-connector.md. Not registered: it cannot run until decision D4 is made and a transport is written.`

Do **not** import it from `connector-runtime.ts` or `index.ts`.

## Commands you will need

| Purpose | Command | Expected |
|---|---|---|
| Typecheck | `pnpm typecheck` | exit 0 |
| This plan's tests | `pnpm --filter @command/core exec vitest run test/docker-connector.test.ts` | all pass |
| All tests | `pnpm test` | all pass |

## Scope

**In scope**
- `docs/design/docker-connector.md` (create)
- `packages/core/src/connectors/docker.ts` (create)
- `packages/core/test/docker-connector.test.ts` (create)

**Out of scope**
- `packages/core/src/connector-runtime.ts`, `packages/core/src/index.ts`: the prototype is not registered or exported.
- `command.example.yaml`, `command.demo.yaml`, `docs/security/threat-model.md`: they change only when the real
  connector is built, after the owner decides.
- Any new dependency, any socket or TLS client code, any real Docker host.
- `packages/db/`.

## Git workflow

Branch `improve/025-docker-connector-design` from `improve/integration`. Two commits are enough:
`Design for the Docker connector: two ways to reach a host, compared` and
`Prototype: a Docker host's containers become resources (not registered)`. Never push.

## Steps

### Step 1: Confirm the API

Work through the six items. If the documentation cannot be reached, stop.

**Verify**: you can state, with a page title for each, the answer to all six.

### Step 2: Write the design document

Write `docs/design/docker-connector.md` with the headings above, in plain sentences, for a reader who owns the
servers but did not write Command. Quote the six lines listed under "Text the design must quote and answer".

**Verify**:
`for h in "Decision needed" "What Command needs from a Docker host" "Option A" "Option B" "What a stolen credential gives an attacker" "Comparison" "Recommendation" "One connection per host" "Identity that survives a redeploy" "Facts and rule matching" "Active and missing" "Failure behavior" "API notes" "Not in the first version"; do grep -q "^## $h" docs/design/docker-connector.md || echo "MISSING: $h"; done`
prints nothing. `grep -c "T8\|T4\|T10" docs/design/docker-connector.md` → at least 3.

### Step 3: Write the prototype and its tests

Create `packages/core/test/docker-connector.test.ts` (no database needed; plain vitest). Fixtures are
container-list responses you write by hand from the shape confirmed in step 1, with obviously fake values.

**Verify**: `pnpm typecheck` → exit 0;
`pnpm --filter @command/core exec vitest run test/docker-connector.test.ts` → all pass.

### Step 4: Prove it is not wired in

**Verify**: `grep -rn "connectors/docker" packages/core/src apps packages/mcp --include=*.ts --include=*.tsx`
prints nothing; `grep -n "docker" packages/core/src/connector-runtime.ts` prints nothing new compared with
`git diff improve/integration -- packages/core/src/connector-runtime.ts` (which must be empty).

## Test plan

In `packages/core/test/docker-connector.test.ts`:

- two containers of one Compose service become one resource with `replicas: 2`
- recreating a container (same project and service, new container id) yields the **same** `externalId`
- a container with no Compose labels uses its name, without the leading slash, as identity and display name
- `metadata.docker.host` comes from the connection's `config.host`, never from the response
- `readFact` (from `rules.ts`) returns `docker.host`, `docker.composeProject`, `docker.image` and a
  `docker.labels.<name>` value from the yielded metadata
- a label with a non-string value or a name outside the rule pattern is dropped; more than 100 labels are capped
- a stopped container is yielded, with its state in metadata
- a transport that throws makes `listResources` throw `ConnectorError` and yield nothing
- a response of the wrong shape throws `ConnectorError`
- `validateConnection` returns `{ ok: false }` with a message, and does not throw, when the transport fails

## Done criteria

- [ ] The heading check in step 2 prints nothing
- [ ] `pnpm typecheck` exits 0
- [ ] `pnpm test` exits 0, including at least 10 new tests in `docker-connector.test.ts`
- [ ] `grep -rn "connectors/docker" packages/core/src apps packages/mcp --include=*.ts --include=*.tsx` prints nothing
- [ ] `git diff improve/integration --stat` lists only the three in-scope files and `plans/README.md`
- [ ] `plans/README.md` row updated

## STOP conditions

- Docker's documentation cannot be reached, or an item cannot be confirmed from an official page.
- The documented container list lacks the labels or names the identity rule needs, so no stable external id
  can be built. Report what is available instead.
- Writing the prototype appears to need a real transport, a new dependency, or registration in the runtime.
- You find yourself choosing between Option A and Option B in code. The prototype must work with either.

## Merge note

Wave 5. Independent of plan 024: this plan does not touch `connector-runtime.ts`. (`plans/README.md` says 024
and 025 both register a connector; 025 deliberately does not.)

## Deploy notes

None. Nothing in this plan runs. The owner reads `docs/design/docker-connector.md` and answers decision D4;
the real connector is a later plan built on this prototype.

## Maintenance notes

- The identity rule is the part most likely to be wrong in practice. Before building the real connector, test
  it against one real host with a Compose stack, a scaled service and a hand-run container.
- When D4 is decided, the follow-up plan adds the transport, the real `secretSchema`, the missing CA field in
  `command.example.yaml`, registration, operator documentation, and a threat-model entry for the new boundary.
- `demo-docker` in `command.demo.yaml` must be set `enabled: false` in that follow-up, as plan 024 did for
  the demo Cloudflare connection, or the demo will show a failing sync.
