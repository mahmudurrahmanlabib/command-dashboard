# ADR-0009: Organization and product logos

- **Status:** Accepted (2026-11-16)

## Context

People recognize organizations and products by their logos faster than by names, especially in a collapsed sidebar. Command is self-hosted, so it can't assume object storage, and uploaded images are a classic stored-XSS vector.

## Decision

- **Storage:** a `media` table holds the bytes (`bytea`), content type, SHA-256 and source (`upload` or `dashboard-icons:<name>`), owned by an organization. `organization.logo` / `product.icon` hold `/api/media/<id>`. Replacing or removing a logo deletes the old row. Only paths matching `/api/media/med_…` are ever rendered.
- **Validation (core/logos):** type sniffed from the bytes (PNG, JPEG, WebP, SVG), 1 MB cap, SVGs with scripts, event handlers, `javascript:` or embedded documents rejected.
- **Serving:** `/api/media/[id]` returns the image only to people who can read the owning organization (404 otherwise), with a sandboxing CSP, `nosniff`, `X-Frame-Options: DENY` and immutable caching. The app-wide CSP is excluded from this path in `next.config.ts` so the stricter policy applies.
- **Permissions:** new `org:update` (owner, admin) for organization logos; `resource:organize` (editor and up) for product logos. Not exposed over MCP.
- **dashboard-icons picker:** the server downloads the catalog index (`metadata.json`) from jsDelivr once a day and the chosen icon on demand, then stores it like an upload. `COMMAND_ICON_SEARCH=false` disables all outbound requests.

## Consequences

- Logos live in the database and are included in `pg_dump` backups.
- Organization names and memberships still come from command.yaml; the logo is the one organization attribute managed in the UI.
