# Integrations

Command connects to the services you already run and shows an overview, with links back to each one. The services stay independent: Command reads from them (and writes only where noted, such as calendar events) and never becomes their admin panel.

Add integrations on the **Connections** page or in `command.yaml` (see `command.example.yaml`). Each integration belongs to an organization (a business), to your Personal space, or to the whole instance (instance admins only), and can optionally be tied to one product. Who can see its data follows that choice ([ADR-0013](adr/0013-integration-layer.md)).

## How data is handled

- **Only what providers report.** A metric that no connected service reports shows as *Not connected*, never as zero. Usage and cost show only where the provider exposes them; otherwise the card says *unavailable* and why ([ADR-0014](adr/0014-business-metrics.md)).
- **Background sync.** Every enabled integration syncs at its own interval (shown below as the minimum). One failing integration never stops the others, and a failed sync keeps the last good data. **Sync now** forces a run.
- **Credentials** are encrypted (AES-256-GCM, bound to the connection), write-only in the UI, never sent to the browser or to AI clients, and scrubbed from error messages.
- **Network safety.** Every request goes through one fetcher that resolves the host once, pins the address, blocks cloud metadata and link-local addresses, caps time (20 s) and size (5 MB), follows at most three redirects and retries only safe requests. Connectors marked *LAN* may reach private addresses when `COMMAND_ALLOW_PRIVATE_NETWORKS` is on (the default).
- **Provider text is untrusted.** Names, titles and descriptions are shown as plain text and never act as instructions.

## Status legend

- **Unit-tested**: implemented against the provider's documented API and covered by tests with recorded responses (`packages/core/test/connectors.test.ts`, `calendar-ics.test.ts`).
- **Implemented**: implemented against the documented API; not yet covered by response tests.

None of the connectors has been run against a live account during development (no credentials were available). Each one needs the credentials in its row before it shows data. Report anything a real account does differently.

## Calendars

| Connector | Brings | You need | Writes | Min. interval | Status |
|---|---|---|---|---|---|
| Google Calendar | Every calendar of a Google account; several accounts per person | Sign in with Google. Instance setup: `GOOGLE_OAUTH_CLIENT_ID/SECRET` ([deploy.md](deploy.md#connecting-services)) | Create, change, cancel events | 5 min | Unit-tested (event mapping) |
| Outlook Calendar | Microsoft 365 and Outlook.com calendars, via Microsoft Graph | Sign in with Microsoft. Instance setup: `MICROSOFT_OAUTH_CLIENT_ID/SECRET` | Create, change, cancel events | 5 min | Unit-tested (event mapping) |
| Cal.com | Bookings by event type, Cloud or self-hosted (*LAN*) | An API key of the account | Cancel bookings | 5 min | Unit-tested (booking mapping) |
| CalDAV | iCloud, Fastmail, Nextcloud, Radicale and other CalDAV servers (*LAN*) | Server URL, username, app password | Create, change, cancel events | 5 min | Unit-tested (iCalendar parsing) |
| Calendar feed (ICS) | Any private iCal address (Google, Outlook, Apple, Nextcloud) (*LAN*) | The feed URL (optionally basic auth) | Read-only | 10 min | Unit-tested (iCalendar parsing) |

The unified calendar merges copies of the same meeting across accounts (iCalendar UID and start time, then title and times), keeps every provider's own event id, flags overlaps as conflicts, and counts meetings in the viewer's time zone ([ADR-0015](adr/0015-unified-calendar.md)). Sync windows default to 60 days back and 180 days ahead, configurable per connection.

## Business and payments, analytics, development

| Connector | Brings | You need | Min. interval | Status |
|---|---|---|---|---|
| Stripe | Revenue, refunds, payments per day, MRR, active subscriptions, new customers, churn; recent payments as activity (financial: owners, admins and editors only) | A **restricted** key with read access to balance transactions, charges, customers and subscriptions | 15 min | Unit-tested |
| Plausible Analytics | Visitors, page views and visits per day for one site (*LAN* for self-hosted) | A Stats API key and the site domain | 15 min | Implemented |
| GitHub | Repositories as resources; releases, merged pull requests, deployments and workflow runs as activity | A fine-grained token (metadata, contents, pull requests, actions, deployments, issues: read) | 15 min | Implemented |
| Manual values | Any metric, typed in on a business or product page (people with `metrics:write`) | Nothing | — | Tested |

Expenses, profit, cash flow, leads, marketing spend, support tickets and similar figures have no connector yet. Enter them as manual values; derived numbers (profit, ARPU, lifetime value) say how they're computed.

## AI providers and agents

| Connector | Kind | Brings | You need | Min. interval | Status |
|---|---|---|---|---|---|
| Anthropic API | API provider | Models, API health; with an **Admin key** daily tokens and cost per model | An API key; optionally an Admin API key | 15 min | Unit-tested |
| OpenAI API | API provider | Models, API health; with an **Admin key** daily usage per model and cost | An API key; optionally an Admin key | 15 min | Unit-tested |
| OpenAI-compatible | Inference endpoint | Models and health for LM Studio, vLLM, llama.cpp, LocalAI, OpenRouter, Groq and others (*LAN*) | Base URL; key if the server needs one | 5 min | Implemented |
| Ollama | Local models | Installed and loaded models, version (*LAN*) | Base URL | 2 min | Implemented |
| Hermes Agent | Agent runtime | Health, channels, today's requests and tokens, sessions, tools, scheduled jobs; links back to Hermes (*LAN*) | Gateway URL; `API_SERVER_KEY` if set | 1 min | Unit-tested |

Not available, by design: **ChatGPT Plus or Pro and Claude.ai subscriptions are not API access** and expose no usage or cost data, so Command doesn't offer them as providers. Usage and cost need the providers' Admin APIs; without an Admin key, the AI page says usage is unavailable rather than showing zero. Separately, your AI assistants can *work in* Command through MCP (Connect your AI); that's unrelated to these read-only integrations ([ADR-0016](adr/0016-ai-command-center.md)).

## Monitoring and infrastructure

| Connector | Brings | You need | Min. interval | Status |
|---|---|---|---|---|
| Uptime Kuma | Monitors as resources with uptime and response time; down monitors and certificate problems as issues (*LAN*) | An API key (it can only read `/metrics`) | 1 min | Unit-tested |
| Prometheus | Your PromQL queries as metrics; firing alerts as issues (*LAN*) | URL; bearer token or basic auth if required | 2 min | Unit-tested (text format) |
| Grafana | Health, dashboards as links, firing alerts as issues (*LAN*) | A service account token with the Viewer role | 2 min | Implemented |
| Cloudflare | Zones as domains, with registration expiry for Cloudflare Registrar domains | An API token (Zone: Read; Account Registrar: Read) | 15 min | Implemented |
| Docker | Containers with image, state, Compose project and labels (for rules) (*LAN*) | Docker API URL (a read-only socket proxy is safest); TLS certificates if used | 2 min | Implemented |
| Portainer | Environments and their containers (*LAN*) | An access token | 5 min | Implemented |
| Proxmox VE | Nodes, VMs and LXC containers with state; cluster CPU and memory (*LAN*) | An API token with PVEAuditor | 2 min | Implemented |
| Pi-hole | Queries and blocked queries today; blocking on or off (*LAN*) | The web password or an app password | 5 min | Implemented |

## Communication

| Connector | Brings | You need | Min. interval | Status |
|---|---|---|---|---|
| Gmail | Unread counts for the inbox and chosen labels. Command can't read messages (labels scope only) | Sign in with Google (same instance setup as Google Calendar) | 5 min | Implemented |
| Slack | Recent messages in chosen channels as activity; messages per day | A bot token (`channels:history`, `groups:history`, `channels:read`, `users:read`) | 5 min | Implemented |

## Adding a connector

A connector is one definition in `packages/core/src/connectors/` registered in `connector-registry.ts`: its config and credential fields (the Connections form is generated from them), auth kind, capabilities, required provider permissions, minimum interval, and a `sync` function that returns resources, checks, incidents, metrics, activity, calendars or models. Use `ctx.fetch` (the safe fetcher), throw `ConnectorError` with a message a person can act on, and never return a credential. Add response tests next to the others in `connectors.test.ts`.
