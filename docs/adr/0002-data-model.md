# ADR-0002: Data model: products, a resource catalog, layout documents

- **Status:** Accepted (Phase 0)
- **Date:** 2026-11-05

## Context

The PRD hierarchy is Instance → Organization → Workspace → Dashboard → Section → Widget. In discussion we found that users think in **products** (AtlasAgents, FlyWP), and that most questions are inventory questions ("everything under AtlasAgents") rather than layout questions. A single provider account can also span several organizations (PRD 3.3, 6.4).

## Decision

1. **Product sits between Organization and resources.** `product(organization_id, name, slug)`. A resource belongs to at most one organization and optionally one product.
2. **The resource catalog is the core.** Dashboards are views over it. The `resource-list` and `product-summary` widgets query the catalog live, and templates build layouts from it (FR-DASH-005).
3. **Ownership is explicit and nullable.** `resource.organization_id IS NULL` means **Unassigned**. Unassigned resources are visible only to people who manage the source connection: the owner org's admins, or instance admins for instance-level connections. Sharing a connection never shares its resources (PRD 6.4).
4. **Provenance is recorded on every resource.**
   - `source`: `manual` (typed by a person), `connector` (synced from a provider) or `ai` (added by an AI client).
   - `assigned_via`: `manual`, `rule` or `ai`, plus `assigned_by_rule_id`.
   - The UI shows this wherever a resource appears.
5. **Identity is stable.** Ids are immutable and prefixed (`res_`, `prd_`, `dsh_`, `chg_`, `rul_` …). Discovered resources are also unique on `(connection_id, external_id)`. Display names are never used as identity (PRD 10.3).
6. **A dashboard layout is one validated JSON document** (`schemaVersion: 1`). It holds sections, and widgets with stable ids, type, config and position. Each section is its own 12-column grid. The document is stored in `dashboard.layout` with a single `revision` counter.
   - Every update is atomic, and optimistic concurrency checks one integer.
   - Every revision is copied to `dashboard_version`, recording who made it and through which channel (`ui` or `mcp`). This is the basis for undo and history (FR-DASH-009).
   - Trade-off: sections and widgets aren't relational rows, so "every widget referencing resource X" means scanning the JSON. That's acceptable at the PRD's scale (200 dashboards).
7. **Resources that disappear are never deleted.** They're marked `missing`, keep their assignments and references, and are restored if they reappear (PRD 10.4, `core/connectors.ts`).
8. **Organizations, members and invitations are Better Auth's tables** (ADR-0003). Command adds `organization_settings` (per-org AI access).

## Consequences

- Workspaces exist (`workspace`) and each org gets a default "General" workspace. Phase 0 has no workspace UI yet.
- Resource-level grants beyond organization membership (FR-RBAC-005) can be added as a `resource_grant` table without changing the visibility function's callers. `visibleResourceCondition` is the single choke point.
