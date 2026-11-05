# Homarr source and license audit (Phase 0)

- **Audited:** `https://github.com/homarr-labs/homarr`, default branch `dev`, shallow clone at commit `8d3ba4e836646978acaec84ead6580dceb97ef12` (committed 2026-11-05), root `package.json` version `2.11.1`.
- **Method:** read-only. Nothing from the clone was installed, built or run. All paths below are relative to the Homarr repo root unless stated otherwise.
- **Labels:** **[read]** means I opened the file or API response. **[inferred]** means a conclusion or recommendation that goes beyond what the files say. **[external]** means it came from the npm registry or GitHub API, not from the clone.

---

## 1. Summary verdict

- **License is permissive and uniform.** Homarr is Apache-2.0 throughout. There is no NOTICE file, so selective borrowing is legally simple: ship the license text, keep attribution, and mark modified files. The default icon set, `homarr-labs/dashboard-icons`, is also Apache-2.0. Some of the *other* icon repos Homarr indexes use different licenses (CC-BY-4.0, GPL-3.0), and Homarr labels two of them wrongly in its own code.
- **The frontend can't be reused.** The app is built on Mantine 9 with CSS modules. Tailwind and shadcn appear only in the separate docs site. No Homarr app or widget component can go into a shadcn/Tailwind app without a rewrite.
- **Homarr no longer uses gridstack.** Current `dev` has its own fixed-geometry layout core plus `@dnd-kit/react` 0.5 for editing. The pure-TS geometry and collision engine (about 1.3k lines, plus about 1.3k lines of specs) could be extracted. The editor around it is tightly bound to Homarr's board contexts, i18n, Mantine and tRPC save path. **Recommendation [inferred]:** use a grid library directly (react-grid-layout or gridstack, both MIT). Look at Homarr's engine only for ideas about nested containers and transactional moves.
- **Patterns are worth more than code.** Three are worth adapting as ideas, not copied: the widget definition pattern (typed kind registry, options factory, `supportedIntegrations`, lazy component), the integration adapter pattern (`Integration` base class plus capability interfaces), and the tRPC-procedure-to-MCP-tool mapping. None of these fit Command's multi-org model as written.
- **Command's two first connectors get little from Homarr.**
  - **Docker:** a first-class subsystem, not an `Integration`. Endpoints are configured only through env vars, held in a process-global singleton, and limited to admins. Only small pieces are worth adapting: endpoint descriptor parsing and CPU-delta stats.
  - **Cloudflare:** Homarr has no Cloudflare integration.
  - **Secrets:** stored with AES-256-CBC, no authentication tag, one global key. Reimplement this.

---

## 2. License obligations

### 2.1 Homarr repository

| Item | Finding | Source |
|---|---|---|
| Root license | Apache License 2.0, full text, 201 lines. Appendix copyright line: `Copyright (c) 2024 Meier Lukas, Thomas Camlong and Homarr Labs` | `LICENSE` [read] |
| Docs app license | Apache-2.0, same text; appendix says `Copyright (c) 2025 ...` (the only difference from the root file, per `diff`) | `apps/docs/LICENSE` [read] |
| Docs license page | Restates Apache-2.0 with a TL;DR table | `apps/docs/docs/community/license.mdx` [read] |
| Sub-package licenses | Every `apps/*/package.json` and `packages/*/package.json` that has a `license` field says `"Apache-2.0"` (37 files). Root `package.json`, `apps/nextjs/package.json`, `tooling/*/package.json` and `tools/*/package.json` have no `license` field, so the root `LICENSE` covers them. No sub-package declares a different license. | grep over `package.json` files [read] |
| NOTICE file | **None.** `find` for `NOTICE*`, `COPYING*` and `LICENSE*` found only the two LICENSE files and the docs `license.mdx` page | [read] |
| Per-file headers | No SPDX or copyright headers in source files. A grep for `SPDX-License-Identifier`, MIT, GPL, MPL and CC strings found nothing, so no vendored third-party code with another license was detected. | [read] |
| Trademark | Apache-2.0 §6 grants no right to the Homarr name or logo. The repo has no separate trademark policy file. | `LICENSE` [read] |

**What Apache-2.0 requires when Command redistributes borrowed Homarr code** (`LICENSE` §4) [read]:
1. §4(a): give recipients a copy of the Apache-2.0 license.
2. §4(b): mark every modified file with a prominent notice that it was changed.
3. §4(c): keep all copyright, patent, trademark and attribution notices from the source that apply to the borrowed parts.
4. §4(d): NOTICE propagation. **Doesn't apply today** because Homarr ships no NOTICE file. Re-check on any future re-sync.
5. §6: don't use Homarr names or marks except to describe where the code came from.
6. §3: the patent license ends for anyone who sues claiming the Work infringes a patent. This needs no action, but legal should know about it.

Command can license its own code however it likes (§4, last paragraph), as long as the Apache-2.0 portions keep these conditions. **[inferred, general licensing knowledge, not legal advice]:** Apache-2.0 code can go into an MIT, Apache-2.0, GPL-3.0 or AGPL-3.0 project. It can't go into a GPL-2.0-only project.

### 2.2 Icon sets

Homarr doesn't bundle third-party icon packs. It indexes remote repositories and stores their URLs in the DB (tables `icon` and `iconRepository` in `packages/db/schema/postgresql.ts`), then serves them from CDN URLs. Repository list: `packages/icons/src/icons-fetcher.ts` [read].

| Repository Homarr indexes | License Homarr's code assigns | Actual repo license | Notes |
|---|---|---|---|
| `homarr-labs/dashboard-icons` (also hard-coded as `iconUrl` CDN links for every integration in `packages/definitions/src/integration.ts`) | `undefined` | **Apache-2.0** [external: GitHub license API, plus the LICENSE file fetched from the `main` and `master` branches, identical]. Appendix: `Copyright (c) 2024 Bjorn Lammers, Meier Lukas, Thomas Camlong and Homarr Labs`. No NOTICE file in the repo root listing. | README "Legal" section: product names and trademarks belong to their owners; the icons are "used for identification purposes only and do not imply endorsement" [external: README] |
| `selfhst/icons` | `"CC0-1.0"` | **CC-BY-4.0** [external: GitHub license API and LICENSE text] | **Homarr's label is wrong.** CC-BY requires attribution. |
| `simple-icons/simple-icons` | `"CC0-1.0"` | CC0-1.0 [external] | The dashboard-icons README notes CC0 "does not waive third-party trademark, patent, or brand-guideline restrictions" |
| `PapirusDevelopmentTeam/papirus-icon-theme` | `"GPL-3.0"` | GPL-3.0 [external] | Copyleft. Don't bundle into a permissive project. |
| `loganmarchione/homelab-svg-assets` | `"MIT"` | MIT [external] | |
| UI glyphs: `@tabler/icons-react` 3.44.0 (most UI and widget icons); `lucide-react` (only 3 Beszel widget files) | n/a | MIT / ISC [external: npm registry] | Normal npm dependencies; nothing to borrow from Homarr |

**What redistributing dashboard-icons means for Command [inferred from Apache-2.0 terms plus the README disclaimer]:**
- **Hot-linking** from jsDelivr, as Homarr does, isn't redistribution, so it creates no license obligation for Command.
- **Bundling** the SVG/PNG files in Command's repo or Docker image is redistribution. Command would then have to include the Apache-2.0 text, keep the dashboard-icons copyright line, and say if any icon was modified.
- **Trademark rights aren't granted.** The icons are third-party logos, for example Docker and Cloudflare. The Apache license covers the collection's copyright only. Each brand's own guidelines still apply, and the icons shouldn't be used in a way that implies endorsement.
- **Don't copy Homarr's license labels.** If Command builds an icon picker, it should take license metadata from each repo itself.

---

## 3. Dashboard grid

### 3.1 Which library

- **Not gridstack (any more).** There's no `gridstack` dependency anywhere in the `package.json` catalog. The only mentions are historical: `CHANGELOG.md` (for example, `@homarr/gridstack` fork bumps, line 3043; "gridstack.js fork to v1.11.2", line 3551), `.vscode/settings.json`, an old blog post, and the word "legacy GridStack gutter" in `apps/nextjs/src/components/board/layout/README.md` [read].
- **Current implementation:** a custom fixed-geometry layout core plus **`@dnd-kit/react` / `@dnd-kit/dom` / `@dnd-kit/abstract` / `@dnd-kit/collision` 0.5.0** for drag and resize, with `@dnd-kit/core` 6.3.1 and `@dnd-kit/sortable` used elsewhere, for example in sortable option lists. Versions come from the root `package.json` catalog; the imports are in `grid-editor.tsx` [read]. The `@dnd-kit/*` 0.x packages are pre-1.0 [external: npm `@dnd-kit/react` latest 0.5.3, MIT].
- **Design** (from `apps/nextjs/src/components/board/layout/README.md`) [read]:
  - Each grid track is a fixed logical 212 × 212 px footprint (`LOGICAL_GRID_CELL_SIZE = 200`, `LOGICAL_GRID_GAP = 12` in `layout/constants.ts`).
  - The whole canvas is scaled as one surface.
  - Persisted `xOffset/yOffset/width/height` are converted to `x/y/w/h`.
  - Edit mode "can use any interaction library" but must normalize through the core.

### 3.2 Where the code lives (`apps/nextjs/src/components/board/`)

| File(s) | Role | Coupling [read: imports] |
|---|---|---|
| `layout/constants.ts`, `layout/types.ts`, `layout/geometry.ts`, `layout/reflow.ts`, `layout/semantics.ts` | Placement types (`GridPlacement {id,x,y,w,h}`), overlap test, vertical reflow and compaction, `placeGridItem`, reading-order sort, ARIA attributes | **Pure TS.** The only external import is the `CSSProperties` type from React. |
| `sections/grid/dnd/engine.ts`, `coordinates.ts`, `targeting.ts`, `types.ts` | Transactional grid engine: `beginGridTransaction`, `previewGridMove`, `previewGridResize`, `commitGridTransaction`, `cancelGridTransaction`, `resolvePinnedGridCollisions`. Supports nested grids (`parentGridId`, `ownerPlacementId`) and swap-or-push collision behaviour. | **Pure TS.** Imports only `~/components/board/layout`. With the layout core this is about 1,275 lines; specs about 1,328 lines (`dnd/*.spec.ts`, `layout/test/*.spec.ts`). |
| `layout/board-lanes.ts`, `layout/normalize-board-layout-bounds.ts` | Map a Homarr `Board` to lanes and bounds | `@homarr/boards/layout-data`, `@homarr/definitions`, `@homarr/validation`, Homarr `Board` type |
| `layout/scaled-board-canvas.tsx` | Scales the canvas | Mantine `Box`, `@homarr/boards/scale`, `@homarr/ui/hooks` |
| `sections/grid/section-grid.tsx` (466 lines), `fixed-grid-item.tsx` (263 lines) | Read-only and edit rendering of a section | Mantine `Box`, `@homarr/boards/context`, `@homarr/boards/edit-mode`, i18n, board selection context |
| `sections/grid/grid-editor.tsx` (1,277 lines) | dnd-kit `DragDropProvider`, `useDraggable`, `useDroppable`, overlay, resize handles | dnd-kit, Tabler icons, `useRequiredBoard`, `useCurrentLayout`, `getWidgetName`, `useI18n` |
| `sections/grid/use-grid-layout-actions.ts` | Commits a transaction into board state | `@homarr/boards/updater` → `packages/boards/src/updater.ts` → `clientApi.board.saveBoard.useMutation` (**tRPC**) |

**Data model behind it** (`packages/db/schema/postgresql.ts`) [read]:
- `board` has many `layout` rows (per breakpoint, with `columnCount`, gutters and `role` of `mobile`, `base` or `custom`).
- `section` rows have `kind` of `"empty"` or `"container"` (`packages/definitions/src/section.ts`).
- `section_layout` rows position sections, with `parentSectionId` for nesting.
- `item` rows (`kind` = widget kind; `options` and `advancedOptions` stored as superjson text) are positioned by `item_layout (itemId, sectionId, layoutId, xOffset, yOffset, width, height)`.

### 3.3 Extract vs use the library directly [inferred]

- **Extractable:** the pure layout and dnd engine modules. They're generic over `TPlacement extends GridPlacement`, well specified, and Apache-2.0.
- **Not worth extracting:** everything that renders or edits, because it's welded to Homarr's board, section and layout contexts, Mantine, i18n and the tRPC save path.
- **Recommendation:** use **react-grid-layout** v2 (MIT, npm latest 2.3.0) or **gridstack** (MIT, 14.1.0) directly, depending on whether Command wants React-native or framework-agnostic [external: npm licenses]. Either already gives drag, resize, compaction, breakpoints and serialized `x/y/w/h`.
- **When Homarr's engine is worth a look:** only if Command needs Homarr-specific behaviour, such as atomic moves between grids, nested container grids or a fixed-scale canvas. Even then, adapt `dnd/engine.ts` and `layout/reflow.ts` with attribution (section 9) instead of the editor.

---

## 4. Widget definition pattern

### 4.1 Where a widget is declared

| Concern | File(s) [read] |
|---|---|
| Kind list and default size | `packages/definitions/src/widget.ts` (`widgetKinds`, `widgetDefaultSizes`, for example `clock: { width: 2, height: 1 }`) |
| Integration requirements | `packages/definitions/src/widget-integration-map.ts` (`widgetIntegrationConfigs`: `supportedIntegrations`, optional `integrationsRequired: false`, `maxIntegrations`; for example `dnsHoleSummary: { supportedIntegrations: getIntegrationKindsByCategory("dnsHole") }`), read through `getWidgetIntegrationConfig(kind)`. Described as "shared by the widget UI and API trust boundary". |
| Definition API | `packages/widgets/src/definition.ts`: `createWidgetDefinition(kind, def).withDynamicImport(loader)` returns `{ definition, componentLoader }`. `WidgetDefinition` fields: `icon` (Tabler), `supportsAdvancedFocus`, `deferUntilVisible`, `queryKey(s)`, `queryMatcher`, `refetchInterval`, `supportedIntegrations`, `integrationsRequired`, `maxIntegrations`, `createOptions(settings)`, `errors` (keyed by tRPC error code), `contextActions`. Component props: `WidgetComponentProps<TKind>` (`options` inferred from `createOptions`, `integrationIds`, `itemId`, `boardId`, `isEditMode`, `setOptions`, `width`, `height`, and others). |
| Options schema | `packages/widgets/src/options.ts` (444 lines). `optionsBuilder.from(factory => ({...}))` with factory inputs `switch`, `text`, `select`, `multiSelect`, `dynamicSelect`, `dynamicMultiSelect`, `number`, `slider`, `location`, `multiText`, `timezoneList`, `dateTimeEventList`, a sortable item list and others. Some inputs take React hooks (`useOptions`) and components (`AddButton`, `ItemComponent`) inline, so this isn't a serializable schema. Values are validated with `zod/v4`. |
| Registration | `packages/widgets/src/registry.ts` (an explicit `widgetModuleLoaders` map of `kind: () => import("./<kind>")`, kept explicit for Next.js and Turbopack), plus `manifest.ts` |
| Rendering | `packages/widgets/src/<kind>/component.tsx` (default export React component; Mantine-based) |
| Data | tRPC router `packages/api/src/router/widgets/<kind>.ts` using `createManyWidgetIntegrationMiddleware("query", "<kind>")` from `packages/api/src/middlewares/integration.ts`, plus server caching in `packages/request-handler/src/*` (Redis-backed `createWidgetRequestHandler`) |
| Text | Translation keys such as `widget.<kind>.error.*` (`@homarr/translation`) |

### 4.2 Representative excerpt

From `packages/widgets/src/dns-hole/summary/index.ts`. Imports omitted; the select `label` mapping is condensed to a comment.

```ts
export const widgetKind = "dnsHoleSummary";

export const { definition, componentLoader } = createWidgetDefinition(widgetKind, {
  supportsAdvancedFocus: false,
  icon: IconAd,
  queryKey: [["widget", "dnsHole"]],
  refetchInterval: 10,
  createOptions() {
    return optionsBuilder.from((factory) => ({
      usePiHoleColors: factory.switch({
        defaultValue: true,
      }),
      layout: factory.select({
        options: (["grid", "row", "column"] as const).map((value) => ({ value, label: (t) => /* i18n */ })),
        defaultValue: "grid",
      }),
    }));
  },
  ...getWidgetIntegrationConfig("dnsHoleSummary"),
  errors: {
    INTERNAL_SERVER_ERROR: {
      icon: IconServerOff,
      message: (t) => t("widget.dnsHoleSummary.error.internalServerError"),
    },
  },
}).withDynamicImport(() => import("./component"));
```

### 4.3 Fit for Command [inferred]

**Worth copying as ideas:**
- One typed `kind` registry.
- Options declared once, with component props inferred from them.
- Integration support declared next to the widget and enforced again on the server.
- Lazy component loaders.
- A per-widget error-code map.

**Don't copy the code itself.** It depends on `@homarr/definitions`, `@homarr/translation`, `@homarr/settings`, Tabler types and tRPC's `DefaultErrorData`. Also, its option inputs embed React hooks and components, which rules out a serializable JSON schema.

**Better for Command:** have each widget declare a Zod schema plus UI hints, converted to JSON Schema. That one schema could drive the shadcn options form, server validation and the MCP tool input schema.

---

## 5. Integration adapter pattern

### 5.1 Base class and interfaces [read]

- **Base class:** `packages/integrations/src/base/integration.ts` (149 lines).
  - `abstract class Integration` takes `IntegrationInput { id, kind?, name, url, externalUrl, decryptedSecrets: {kind, value}[] }`.
  - Helpers: `getSecretValue(kind)`, `hasSecretValue`, `url()`, `externalUrl()`, `webSocketUrl()`, and `getHttpAuthenticationAsync()`, which reads the declarative `httpAuth` from definitions.
  - `testConnectionAsync()` wraps the abstract `testingAsync({ fetchAsync, dispatcher, axiosInstance, options: { ca, checkServerIdentity } })` with custom-CA and TLS handling.
  - Error handling: the class decorator `@HandleIntegrationErrors([])`.
- **Capability interfaces:** `packages/integrations/src/interfaces/*`, for example `dns-hole-summary/dns-hole-summary-integration.ts`:
  ```ts
  export interface DnsHoleSummaryIntegration {
    getSummaryAsync(): Promise<DnsHoleSummary>;
    enableAsync(): Promise<void>;
    disableAsync(duration?: number): Promise<void>;
  }
  ```
  A concrete adapter is `class PiHoleIntegrationV6 extends Integration implements DnsHoleSummaryIntegration` (`packages/integrations/src/pi-hole/v6/pi-hole-integration-v6.ts`).
- **Factory:** `packages/integrations/src/base/creator.ts` (424 lines). A map of `kind → async (input) => new XIntegration(input)` with dynamic imports.
- **Integration metadata:** `packages/definitions/src/integration.ts` (1,249 lines). Each kind has `name`, `iconUrl` (dashboard-icons CDN), `secretKinds` (alternative sets), `category`, `httpAuth`, `features.docker.aliases` and more. `integrationSecretKindObject` marks each secret kind `isPublic` or not.
- **Package dependencies:** `@homarr/integrations` depends on `@homarr/common`, `core`, `db`, `definitions`, `image-proxy`, `redis`, `translation` and `validation` (`packages/integrations/package.json`). Session caching in `base/session-store.ts` uses `@homarr/redis`.

### 5.2 Secret storage and encryption [read]

- **Table** `integrationSecret (integrationId, kind, value, updatedAt)`, primary key `(integrationId, kind)`; `value` typed as `` `${string}.${string}` `` (`packages/db/schema/postgresql.ts`).
- **Encryption:** `packages/common/src/encryption.ts`.
  - Algorithm: **`aes-256-cbc`**, random 16-byte IV, stored as `hex(ciphertext).hex(iv)`.
  - Key: `SECRET_ENCRYPTION_KEY` (64 hex chars) from env (`.env.example`). It falls back to **64 zeros** if the variable is missing ("should only be the case in CI").
  - There's an HMAC-SHA256 keyed fingerprint helper for cache and session identity.
- **Decryption** happens in tRPC middleware (`packages/api/src/middlewares/integration.ts`, lines ~118 and ~212). Permission is checked first (`throwIfActionIsNotAllowedAsync`); then the decrypted secrets are passed to the adapter through `ctx.integration.decryptedSecrets`.
- The same `encryptSecret`/`decryptSecret` functions protect assistant API keys and custom-widget secrets (`packages/api/src/router/assistant.ts`, `router/custom-widget/preview-base-procedures.ts`).

**Assessment [inferred]:** Don't reuse this.
- CBC without a MAC isn't authenticated encryption.
- There's no key identifier or rotation path.
- There's no binding of ciphertext to the owning row or tenant (no AAD).
- The silent zero-key fallback is dangerous.

Command should use AES-256-GCM (or libsodium secretbox) with a key version prefix and AAD such as `orgId:connectorId:secretKind`.

### 5.3 Docker [read]

Docker is **not** an `Integration` subclass. There's no `docker`, `portainer` or similar kind in `packages/definitions/src/integration.ts`. It's a separate subsystem:

- **`packages/docker/`** (`@homarr/docker`, Apache-2.0; depends on `dockerode` 5.0.1, `@homarr/common`, `core`, `definitions`)
  - `src/env.ts`: endpoints come only from env: `DOCKER_ENDPOINTS` (JSON descriptors), legacy `DOCKER_HOSTNAMES`/`DOCKER_PORTS`, `DOCKER_SOCKET_PATHS`, plus `ENABLE_DOCKER` (default true).
  - `src/endpoint-descriptor.ts` (154 lines): descriptor parsing and validation. Transports are `socket`, `tcp` (requires `allowInsecure: true`) and `tls` (cert/key/CA **file paths**). Capabilities are `inventory`, `logs`, `lifecycle` and `remove`. Kind is `docker` or `podman`. `scope` is always `"admin"`.
  - `src/singleton.ts`: `DockerSingleton`, a process-global cache of `dockerode` instances that defaults to `/var/run/docker.sock`.
  - `src/shared.ts`: state, CPU and memory → `MantineColor` maps (UI coupling in a backend package).
  - `src/labels.ts`, `src/discovery/*`: container-label discovery (`homarr.*` and `homepage.*` labels).
- **`packages/request-handler/src/docker.ts`** (567 lines)
  - `getContainersWithStatsAsync` uses timeouts and `Promise.allSettled` across endpoints.
  - It computes CPU % from cached previous counters, because Docker's one-shot stats return no usable `precpu_stats` baseline (comment at around line 351).
  - It resolves container icons through a DB query on the `icon` table.
  - Results are cached through the Redis-backed `createWidgetRequestHandler`.
- **`packages/api/src/router/docker/docker-router.ts`**: every procedure (`getContainers`, `getEndpoints`, `startAll`, `stopAll`, `restartAll`, `removeAll`, `logs`, `subscribeLogs`, reconciliation) is `permissionRequiredProcedure.requiresPermission("admin")`, gated by `middlewares/docker.ts` (`ENABLE_DOCKER`).
- **Widget:** `packages/widgets/src/docker/` (`dockerContainers`; options include `endpointIds` read from `clientApi.docker.getEndpoints`).

**Reuse [inferred]:** adapt small pieces only.
- **Worth adapting:**
  - The descriptor and transport schema with its capability flags.
  - The CPU-delta technique.
  - Per-endpoint timeout and `allSettled` aggregation.
  - Label-based discovery as a feature idea.
- **Don't reuse:**
  - The env-only, process-global, admin-only endpoint model. Command needs per-org connector rows with TLS material stored encrypted in the DB, not as file paths.
  - The Redis cache and DB icon lookups.
  - The Mantine colour maps.
- **Underlying library:** use `dockerode` (Apache-2.0) directly.

### 5.4 Cloudflare

**No Cloudflare integration exists.** A case-insensitive search for `cloudflare` across the repo finds only `bun.lock` (transitive `pg-cloudflare` and `@cloudflare/workers-types` peer entries) and a Traefik DNS-challenge example in `apps/docs/docs/advanced/proxy/index.mdx` [read]. Command must write this connector from scratch. For example, it could use the official `cloudflare` npm SDK (Apache-2.0, latest 7.3.0) [external] or the REST API directly.

---

## 6. Multi-tenancy and permissions model

### 6.1 What Homarr has [read]

- **Identity:** `user` table with a `provider` column (credentials, OIDC or LDAP, per `packages/auth/providers/*`), plus `account`, `session` and `verificationToken` tables. Auth is **Auth.js / `next-auth` 5.0.0-beta.32** with `@auth/drizzle-adapter` (`packages/auth/package.json`), not Better Auth. Each `apiKey` row belongs to one user and has a `readOnly` flag and optional OAuth client fields.
- **Groups:** `group` (globally **unique `name`**, `ownerId`, home boards, `position`), `groupMember (groupId, userId)` and `groupPermission (groupId, permission)`. Built-in groups are `everyone` and `credentials-admin` (`packages/definitions/src/group.ts`).
- **Global permission keys** (`packages/definitions/src/permissions.ts`): `board-{create, view-all, modify-all, full-all}`, `app-*`, `integration-{create, use-all, interact-all, full-all}`, `search-engine-*`, `media-*`, `other-view-logs` and `admin`. Each has a parent/child implication graph (`groupPermissionParents`). A user's effective permissions are the union of their groups' permissions, computed at session creation (`packages/auth/callbacks.ts`, `getCurrentUserPermissionsAsync`).
- **Resource grants:**
  - Boards: `boardUserPermission` and `boardGroupPermission` with `view < modify < full`, plus `board.creatorId` and `board.isPublic`. Resolved in `packages/auth/permissions/board-permissions.ts` (`constructBoardPermissions`): the creator, any explicit grant, a global `board-*-all` key, or `isPublic` for view.
  - Integrations: `integrationUserPermission` and `integrationGroupPermissions` with `use < interact < full` (`packages/auth/permissions/integration-permissions.ts`).
  - Apps, search engines and media have only global permissions; there are no per-resource grant tables.
- **No tenant entity.** A grep of the schema for `organization`, `tenant` and `workspace` finds nothing. `board.name` is globally unique. Integrations, secrets, apps, icons, server settings, search engines and Docker endpoints are all instance-global.

### 6.2 Why it doesn't map to org → workspace → dashboard [inferred from the above]

- **Single-tenant by design.** There's no org or workspace scope column on any table. The `*-all` keys and `admin` are instance-wide, so in Command they would cut across orgs.
- **Global uniqueness clashes with tenancy.** Board names and group names would collide across orgs.
- **Membership has no roles.** Group membership is a plain row with no role. Command needs a per-org and per-workspace role (owner, admin, member, viewer) that is separate from resource grants.
- **No inheritance chain.** Board grants attach directly to the board. Nothing sits between the instance and the board (no org, no workspace) to inherit from.
- **Connectors and secrets aren't owned by anyone.** Integrations, their secrets and Docker endpoints have no owning org. Docker is hard-coded to admin scope.
- **What does carry over conceptually:**
  - The permission-ladder idea (`view < modify < full`; `use < interact < full`).
  - "Grant to user OR group" tables per resource type.
  - Server-side enforcement of a widget's integration access before decrypting secrets.

Command would rebuild these with `orgId`/`workspaceId` scoping, using Better Auth's organization primitives. **[inferred]** I haven't verified what Better Auth's organization plugin provides; that belongs in Command's own Better Auth research.

---

## 7. UI stack

- **Main app = Mantine 9.6.0.** `apps/nextjs/package.json` lists `@mantine/core`, `form`, `modals`, `notifications`, `dropzone`, `tiptap` and `lightbox`, plus `mantine-datatable`, `mantine-react-table` and `@gfazioli/mantine-onboarding-tour`. Styling is CSS modules plus `postcss-preset-mantine` (`apps/nextjs/postcss.config.*`). There's no Tailwind in `apps/nextjs` [read].
- **Files importing `@mantine/*`** (grep count of `.ts`/`.tsx` files): `apps/nextjs` 275, `packages/widgets` 197 (out of 216 `.tsx` files), `packages/ui` 40, `packages/spotlight` 28, `packages/custom-widgets` 28, `packages/forms-collection` 17, and a few in other packages [read].
- **Mantine leaks into data and backend code:** `board.itemRadius` is typed `MantineSize` in the DB schema; `packages/docker/src/shared.ts` returns `MantineColor`; the clock widget offers Mantine theme colour names as options [read].
- **Tailwind v4 and shadcn appear only in `apps/docs`** (the Fumadocs documentation site): `tailwindcss ^4.3.3`, `@tailwindcss/postcss`, `tailwind-merge`, and `apps/docs/components.json` (shadcn style `base-nova`, `iconLibrary: "tabler"`) with stock-looking primitives in `apps/docs/src/components/ui/*` (button, card, dialog, select and others). `@shadcn/react` 0.2.1 is in the root catalog but no workspace `package.json` references it [read].
- **Icons:** `@tabler/icons-react` throughout; `lucide-react` in 3 Beszel widget files [read].

**Conclusion [inferred]:** no Homarr app or widget component can go into a shadcn/Tailwind app without a rewrite. Only framework-free logic can be borrowed: pure TS helpers such as the grid engine, the Docker stats maths and option-type inference. The docs site's shadcn primitives aren't worth taking from Homarr; Command should generate them from shadcn upstream (MIT) with the shadcn CLI.

---

## 8. Reuse decision table

| Component | Decision | Reason |
|---|---|---|
| Grid drag/resize editor (`apps/nextjs/src/components/board/sections/grid/grid-editor.tsx`, `section-grid.tsx`, `fixed-grid-item.tsx`) | **Use underlying library directly** (react-grid-layout or gridstack; or dnd-kit) | Editor depends on Homarr board contexts, i18n, Mantine and the tRPC `saveBoard` path; Homarr itself dropped gridstack for a bespoke design |
| Grid geometry and collision engine (`board/layout/{geometry,reflow,semantics,types,constants}.ts`, `board/sections/grid/dnd/{engine,coordinates,targeting,types}.ts`) | **Adapt (optional)** | Pure TS, generic, well tested, Apache-2.0. Only worth it if Command needs nested container grids or atomic moves between grids; tuned to Homarr's fixed 212 px scaled canvas. |
| Board, section, layout and item schema (`packages/db/schema/postgresql.ts`) | **Reimplement** | No tenant scoping, globally unique board names, superjson text options, kept for both SQLite and PostgreSQL |
| Widget definition API (`packages/widgets/src/definition.ts`, `options.ts`, `registry.ts`; `packages/definitions/src/widget*.ts`) | **Adapt (pattern only)** | Good shape (typed kind registry, inferred option props, declared integrations, lazy loaders, error map), but coupled to Homarr packages; option inputs embed React hooks, so it's not serializable. Use Zod/JSON Schema so one schema drives the form, validation and MCP. |
| Widget components (`packages/widgets/src/*/component.tsx`) | **Reimplement** | Mantine-based (197 files import Mantine) and wired to `clientApi` (tRPC) |
| Integration base class and capability interfaces (`packages/integrations/src/base/integration.ts`, `interfaces/*`) | **Adapt** | Small, sensible contract (`IntegrationInput` with decrypted secrets, `testingAsync`, capability interfaces), but depends on `@homarr/core` http/TLS helpers, `@homarr/definitions` and Redis session store |
| Secret encryption (`packages/common/src/encryption.ts`) | **Reimplement** | AES-256-CBC without authentication, single global env key with a zero-key fallback, no key versioning, no AAD or tenant binding |
| Docker connector (`packages/docker/*`, `packages/request-handler/src/docker.ts`, `packages/api/src/router/docker/*`) | **Adapt selectively, otherwise use `dockerode` directly** | Worth adapting: descriptor and transport schema with capabilities, CPU-delta stats technique, per-endpoint timeouts. Not reusable: env-only, process-global, admin-only endpoint model; Redis/DB/Mantine coupling. |
| Cloudflare connector | **Use underlying library directly** (`cloudflare` SDK or REST) | Homarr has no Cloudflare integration |
| Users, groups and permissions (`packages/definitions/src/permissions.ts`, `packages/auth/permissions/*`) | **Reimplement** | Single-tenant global groups and keys; doesn't fit org → workspace → dashboard. Keep only the ladder and user-or-group grant concept. |
| Auth (`packages/auth/*`, next-auth v5 beta) | **Reimplement** (Better Auth) | Different auth library |
| MCP server (`packages/api/src/mcp.ts`, `mcp-tools.ts`) | **Adapt (pattern only)** | Builds MCP tools from tRPC procedures' `.meta({ mcp: { enabled, description } })` with an Ajv validator; a good idea for Command, but tied to Homarr's tRPC routers |
| UI kit (`packages/ui`, `apps/nextjs` components) | **Reimplement** with shadcn/Tailwind | Mantine 9 plus CSS modules |
| Docs-site shadcn primitives (`apps/docs/src/components/ui/*`) | **Use underlying library directly** (shadcn CLI) | Stock shadcn components; take them from upstream, not Homarr |
| Integration icons (`homarr-labs/dashboard-icons`) | **Use directly** (CDN hot-link, or bundle with attribution) | Apache-2.0; trademarks stay with their owners |
| Icon repository indexer (`packages/icons/src/*`) | **Adapt (idea) or reimplement** | Useful multi-source indexer, but its license labels are wrong (`selfhst/icons` is CC-BY-4.0, not CC0; dashboard-icons is labelled `undefined`) |
| UI glyph icons | **Use underlying library directly** (`lucide-react` ISC, or `@tabler/icons-react` MIT) | Normal npm dependencies |

---

## 9. Attribution steps for anything Command borrows

These apply to any file copied or adapted from Homarr. Re-implementing an idea without copying code creates no obligation, but crediting it in docs is still good practice.

1. **Pin provenance.** Record the source commit (`homarr-labs/homarr@8d3ba4e836646978acaec84ead6580dceb97ef12`) and the original path for every borrowed file.
2. **Ship the license (§4(a)).** Add the full Apache-2.0 text to Command, for example `LICENSES/Apache-2.0.txt` or `third_party/homarr/LICENSE`, copied from Homarr's `LICENSE`.
3. **Add a third-party notices file.** Create `THIRD_PARTY_NOTICES.md`, or a `NOTICE` file if Command adopts one. For each source list: "Homarr, https://github.com/homarr-labs/homarr, Copyright (c) 2024 Meier Lukas, Thomas Camlong and Homarr Labs, Apache-2.0", plus a table mapping each Homarr path to its Command path.
4. **Header every borrowed file (§4(b), §4(c)).** Homarr files have no per-file headers to keep, so add one:
   ```ts
   // SPDX-License-Identifier: Apache-2.0
   // Portions derived from Homarr (https://github.com/homarr-labs/homarr),
   // <original/path.ts> @ 8d3ba4e8, Copyright (c) 2024 Meier Lukas, Thomas Camlong and Homarr Labs.
   // Modified by the Command contributors: <one-line summary of changes>.
   ```
5. **NOTICE propagation (§4(d)).** Not needed today because Homarr has no NOTICE file. On any re-sync, check again for a NOTICE file and propagate it if one has appeared.
6. **No Homarr branding (§6).** Don't use the Homarr name or logo in the product, and rename the `homarr.*` Docker label namespace (`packages/docker/src/labels.ts`) to Command's own if the idea is adopted. Saying "derived from Homarr" in notices is allowed.
7. **If Command bundles dashboard-icons:**
   - Include its Apache-2.0 text and the line "Copyright (c) 2024 Bjorn Lammers, Meier Lukas, Thomas Camlong and Homarr Labs".
   - Note any modified icons.
   - Add a trademark disclaimer: logos are the property of their owners and are used for identification only.
   - Hot-linking from the CDN avoids the redistribution obligations, but the trademark disclaimer is still advisable [inferred].
8. **Other icon sources:**
   - selfh.st icons (CC-BY-4.0): give credit, link to the license and indicate any changes.
   - Don't bundle Papirus (GPL-3.0) into a permissive distribution.
   - Read license metadata from the source repos, not from Homarr's `packages/icons/src/icons-fetcher.ts`.
9. **Enforce it [inferred, recommended].** Add a CI check that every file with a `Portions derived from Homarr` header has a matching entry in `THIRD_PARTY_NOTICES.md`.
