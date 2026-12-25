# Command

**Connect every account. Your AI organizes it. You see what's healthy.**

Command is an open-source, self-hosted command center for everything you run across companies and ventures: businesses and their products, calendars, AI providers and agents, applications, domains, servers and containers. Connect your accounts and your own AI assistant (Claude, ChatGPT, Claude Code, or any MCP client). The AI reads your catalog, proposes how to organize it, and writes rules that keep it organized. Nothing changes until you approve it in Command.

> **Status: Phase 1 in progress.** The integration layer, business metrics, unified calendar, AI center and dashboard sharing are built and tested against recorded provider responses, not yet against live accounts. See [status](#status).

## How it works

```
 Connectors (Cloudflare, Docker)        Your AI (via MCP)               You
   report facts ──────────▶  Unassigned ◀── reads, proposes ──▶  Inbox: approve / reject
                              │                  writes rules            │
                              ▼                                          ▼
                     Rules sort new items  ─────────▶  Organizations → Products → Resources
                     on every sync                     Dashboards are views over this catalog
```

- **Multi-organization by design.** Every organization is a security boundary. One shared Cloudflare account can feed several organizations without anyone seeing what isn't theirs.
- **AI-native, permission-first.** AI clients sign in with OAuth as you, can only *propose* changes (the content calendar aside), and never see credentials. You approve each change set in Command, and every action is audited.
- **Self-maintaining.** Classification rules match stable provider facts (account, host, labels), never names, and run on every sync.
- **Health at a glance.** Days until each domain expires, uptime, how many issues are open at once, and where instances are hosted, per organization or product.
- **Organizations.** Revenue, MRR, ARR, customers, churn, traffic and operational numbers per organization and product, from Stripe, Plausible, GitHub and manual values. Only what sources report: *Not connected* is never shown as zero.
- **One calendar.** Google, Outlook, Cal.com, CalDAV and ICS feeds, several accounts each, merged and deduplicated, with meeting insights in your time zone and event actions where providers allow them.
- **Content calendar.** Posts for every platform, tasks for each person and ideas, beside your meetings. Your AI saves to it directly, and every change can be undone ([ADR-0019](docs/adr/0019-content-calendar.md)).
- **AI center.** Anthropic, OpenAI, OpenAI-compatible servers, Ollama and Hermes agents: health, models, and usage and cost only where providers expose them.
- **Dashboards.** One engine for every view: drag and drop, 20 widget types, refresh intervals, full screen, read-only share links and embeds.
- **Internal by design.** People, organizations, roles and provider accounts live in one `command.yaml`. No sign-up, no invitations. Username and password sign-in with optional or required two-factor (TOTP).
- **Self-hosted.** Docker Compose and PostgreSQL. No SaaS account and no telemetry.

## Quick start

```bash
cp .env.example .env                    # set BETTER_AUTH_SECRET and COMMAND_ENCRYPTION_KEY (openssl rand -base64 32)
cp command.example.yaml command.yaml    # declare yourself, your organizations and accounts
pnpm command hash-password              # paste the hash into command.yaml (or use password: ${ENV_VAR})
docker compose up -d                    # then open http://localhost:3000 and sign in
```

See [docs/deploy.md](docs/deploy.md) for integrations setup (Google and Microsoft sign-in), remote AI access (tunnel or reverse proxy), backups and local development, and [docs/integrations.md](docs/integrations.md) for every connector, what it needs and what it brings.

## Repository

| Path | What's there |
|---|---|
| `apps/web` | Next.js 16 app: UI, Better Auth, `/api/mcp`, OAuth discovery |
| `packages/core` | All domain logic and authorization, shared by the UI and MCP |
| `packages/mcp` | MCP server (11 tools) and an end-to-end OAuth + MCP test client |
| `packages/db` | Drizzle schema and migrations |
| `docs/` | PRD changes [v1.1](docs/prd/v1.1-changes.md) and [v1.2](docs/prd/v1.2-changes.md), [ADRs](docs/adr), [integrations](docs/integrations.md), [threat model](docs/security/threat-model.md), [Homarr audit](docs/research/homarr-audit.md) |
| `command.example.yaml` | Annotated configuration: users, organizations, connections |

## Status

**Built and tested** (146 tests, most against PostgreSQL, a production build, and a browser smoke test of the main journeys):

- [x] `command.yaml` and in-app management of people, organizations, memberships and connections; username sign-in with TOTP two-factor
- [x] Catalog, Unassigned inbox, rules, change sets with human approval, MCP (OAuth 2.1, propose-only writes)
- [x] Integration layer: connector registry (23 connectors), per-part sync with independent failure, background scheduler, Sync now, SSRF-safe fetching, encrypted write-only credentials, OAuth sign-in for Google and Microsoft ([ADR-0013](docs/adr/0013-integration-layer.md))
- [x] Organizations: per-organization and per-product KPIs, derived figures that say how they're computed, manual values, activity feed, financial data behind a permission ([ADR-0014](docs/adr/0014-business-metrics.md))
- [x] Unified calendar: day, week, month, agenda and timeline views, filters by organization and category, deduplication, conflicts, meeting insights, create/change/cancel where providers allow ([ADR-0015](docs/adr/0015-unified-calendar.md))
- [x] AI center: providers, models, agents, usage and cost only where reported ([ADR-0016](docs/adr/0016-ai-command-center.md))
- [x] Dashboards: 20 widget types, per-widget error isolation, refresh intervals, full screen, read-only share links and embeds ([ADR-0017](docs/adr/0017-dashboard-sharing.md))
- [x] Docker image with migrations on start and a health check

**Needs your credentials** before it shows data (nothing is faked in the meantime): every connector. Google Calendar, Gmail and Outlook also need a one-time OAuth client per instance (`GOOGLE_OAUTH_*`, `MICROSOFT_OAUTH_*`). Connectors are tested against recorded provider responses; please report anything a live account does differently.

**Not built yet:** connectors for expenses, support tickets, CRM and ad platforms (use manual values meanwhile); REST API; passkeys and SSO; restore-version UI; command palette; an MCP-only exposure mode for tunnels; a separate sync worker.

## License

To be decided before the first public release (Apache-2.0 or AGPL-3.0). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
