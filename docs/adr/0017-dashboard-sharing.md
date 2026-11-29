# ADR-0017: Dashboard engine extensions, share links and embeds

- **Status:** Accepted (2026-11-29). Extends the dashboard model in ADR-0002.

## Context

Dashboards are the one engine for organization, business, personal, infrastructure and AI views. They needed widgets for the new data, a widget that fails without blanking the page, refresh intervals and full screen for wall displays, and a way to show a dashboard to people without an account (investors, a TV in the office, an intranet page) without weakening the security model.

## Decision

1. **Nine connected widget types** (metric, metric chart, business KPIs, activity, agenda, meeting stats, AI usage, AI providers, integrations) join the existing ones, with per-widget configuration validated by `normalizeLayout`. Each widget loads its own data and fails alone: `getDashboard` returns `errors[widgetId]` and the others render. Personal-space dashboards show everything their owner connected; organization dashboards show what belongs to the organization.
2. **Settings** live in the layout (`settings.refreshSeconds`: 0, 30, 60, 300, 900). An open dashboard refreshes itself at that interval while visible and not being edited. Full screen uses the browser's Fullscreen API. The 7/30/90-day pills apply to every ranged widget.
3. **Share links** (`dashboard_share`): owners and admins (`dashboard:share`, never AI clients) create read-only links. The token is 256 random bits, shown once; only its SHA-256 is stored. Links can expire (1 to 365 days) and be revoked, and at most 20 are active per dashboard.
4. **The share context.** Opening a link builds `AuthContext.forShare` in core: one organization, read-only permissions (`org:read`, `dashboard:read`, `resource:read`, `connection:read`, `calendar:read`, plus `finance:read` only if the link includes financial data), no Unassigned resources, and only the linked dashboard (`getDashboard` refuses any other id). The link works only while its maker can still share that dashboard, and isn't blocked. Every failure is the same 404.
5. **Shared data is reduced further.** Meetings keep times, titles and calendar names but lose links, locations, descriptions, organizers and attendees; integrations and AI providers lose raw errors, account names and internal URLs; uploaded logos are replaced by monograms (media stays session-only). Internal links are inert in the shared view.
6. **Embeds** use `/embed/<token>` and work only for links made with embedding on. `src/proxy.ts` sets `frame-ancestors 'self'` plus the origins in `COMMAND_EMBED_ORIGINS` at runtime; everything else keeps `frame-ancestors 'none'` and `X-Frame-Options: DENY`. Shared pages are `noindex` and send no referrer.

## Consequences

- Anyone holding a link sees the dashboard as it changes until it's revoked or expires; the dialog says so and lists who made each link and when it was last opened.
- Embeds inside third-party pages can't set the time-zone cookie, so they show times in UTC.
