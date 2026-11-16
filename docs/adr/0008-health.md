# ADR-0008: Health data and widgets

- **Status:** Accepted (2026-11-16)

## Context

Organizing links isn't enough: people open the dashboard to see whether things are OK. The owner asked for four answers on every dashboard: days until domains expire, latest uptime, concurrent issues, and where instances are hosted.

## Decision

- **Facts on the resource:** `expires_at` (domains, certificates, subscriptions), `hosting_provider` and `hosting_region`. Connectors set them; `DiscoveredResource` carries `expiresAt` and `hosting`, and a connection's `config.hosting` from command.yaml is the fallback for everything it discovers (e.g. all containers on one Hetzner host).
- **Time series:** `uptime_check` (resource, time, ok, latency, status code, source) and `incident` (resource, title, severity, open/resolved, start, end, source). Rows cascade with their resource. Incident titles are provider text: untrusted, rendered as text.
- **Read models in `@command/core/health`:** `getDomainExpiry`, `getUptime` (overall %, daily series, up/down now, per resource), `getIssues` (open now, severity counts, open-at-once series every 6 hours, peak, MTTR) and `getHosting` (providers and regions for applications, servers, containers and services). All of them filter with `visibleResourceCondition(ctx)` first, so scope and tenant isolation are the same as search.
- **Widgets:** `domain-expiry`, `uptime`, `issues`, `hosting` in the registry, optionally scoped to a product. `getDashboard` computes their data per widget. The UI draws them with shadcn charts (Recharts). AI clients see them through `get_widget_types` and can place them through change sets like any widget.

## Consequences

- The charts are only as current as their sources. Until the Cloudflare and Docker connectors and Command's own checker exist, the demo seed is the only writer.
- `uptime_check` grows linearly (one row per check). A retention job (e.g. 90 days raw, daily rollups after) is needed before real checking ships.
