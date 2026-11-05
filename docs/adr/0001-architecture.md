# ADR-0001: Architecture and repository layout

- **Status:** Accepted (Phase 0)
- **Date:** 2026-11-05

## Context

PRD 11 calls for a web dashboard, a REST API and an MCP server that share one set of authorization and validation rules (AC-11). Product direction (PRD v1.1 changes): Command is AI-native, the user's own AI organizes everything with the user's approval, and the full feature set ships as open source. Decisions already made: start a new repo and borrow from Homarr selectively, and support PostgreSQL only.

## Decision

A pnpm monorepo with one deployable app and three internal packages:

| Package | Role | Depends on |
|---|---|---|
| `packages/db` | Drizzle schema, migrations, prefixed id generator | `drizzle-orm`, `pg` |
| `packages/core` | All domain logic: authorization, catalog, dashboards/layout, widgets, change sets, rules, connectors/sync, audit, crypto. No HTTP and no framework code. | `db` |
| `packages/mcp` | MCP server: a thin adapter that maps tools to `core` calls | `core`, `@modelcontextprotocol/server` v2 |
| `apps/web` | Next.js 16 (App Router) UI, Better Auth routes, MCP HTTP endpoint, server actions | all of the above |

- **One authorization path.** The UI's server actions, the future REST routes and every MCP tool build a `Principal`, load an `AuthContext`, and call `core`. No permission logic lives in `apps/web` or `packages/mcp`.
- **PostgreSQL only.** We use Postgres features directly: a GIN full-text index, partial unique indexes, `FOR UPDATE` locking and JSONB. There is no Redis or separate search engine in the MVP (PRD 11.7).
- **Stack versions** were pinned at the latest stable releases on 2026-11-05: Next 16.4, React 19.3, Better Auth 1.7, Drizzle 0.45, MCP TypeScript SDK v2.4 (spec 2026-07-28), Tailwind 4.3, shadcn/ui (radix-nova), react-grid-layout 2.3, Zod 4.6, TypeScript 6.0.
- **Homarr:** we copy no code (see `docs/research/homarr-audit.md`). Homarr's UI is Mantine-based and its permission model is single-tenant. We use react-grid-layout directly for the grid. Homarr's widget-definition and integration-adapter *patterns* informed `core/widgets.ts` and `core/connectors.ts`.

## Consequences

- The MCP server can run as its own process later, for the "only expose MCP publicly" deployment (PRD 8.11), because it depends only on `core` and `db`. In Phase 0 it's mounted inside the web app at `/api/mcp`.
- A documented REST API (PRD 11.6) becomes a thin layer of route handlers over `core`. It isn't built in Phase 0.
- `THIRD_PARTY_NOTICES.md` records zero borrowed Homarr files so far. Any future borrowing follows the audit's attribution steps.
