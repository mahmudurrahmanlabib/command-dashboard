# Command

**Connect every account. Your AI organizes it. You see what's healthy.**

Command is an open-source, self-hosted dashboard for everything you run across companies and ventures: applications, domains, servers, containers and repositories. Connect your accounts and your own AI assistant (Claude, ChatGPT, Claude Code, or any MCP client). The AI reads your catalog, proposes how to organize it, and writes rules that keep it organized. Nothing changes until you approve it in Command. Every dashboard shows health at a glance: domain expiry, uptime, concurrent issues and where things are hosted.

> **Status: Phase 0 (technical validation).** Not ready for production use yet. See [what's done](#phase-0-status).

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
- **AI-native, permission-first.** AI clients sign in with OAuth as you, can only *propose* changes, and never see credentials. You approve each change set in Command, and every action is audited.
- **Self-maintaining.** Classification rules match stable provider facts (account, host, labels), never names, and run on every sync.
- **Health at a glance.** Days until each domain expires, uptime, how many issues are open at once, and where instances are hosted, per organization or product.
- **Internal by design.** People, organizations, roles and provider accounts live in one `command.yaml`. No sign-up, no invitations. Username and password sign-in with optional or required two-factor (TOTP).
- **Self-hosted.** Docker Compose and PostgreSQL. No SaaS account and no telemetry.

## Quick start

```bash
cp .env.example .env                    # set BETTER_AUTH_SECRET and COMMAND_ENCRYPTION_KEY (openssl rand -base64 32)
cp command.example.yaml command.yaml    # declare yourself, your organizations and accounts
pnpm command hash-password              # paste the hash into command.yaml (or use password: ${ENV_VAR})
docker compose up -d                    # then open http://localhost:3000 and sign in
```

See [docs/deploy.md](docs/deploy.md) for remote AI access (tunnel or reverse proxy), backups and local development.

## Repository

| Path | What's there |
|---|---|
| `apps/web` | Next.js 16 app: UI, Better Auth, `/api/mcp`, OAuth discovery |
| `packages/core` | All domain logic and authorization, shared by the UI and MCP |
| `packages/mcp` | MCP server (8 tools) and an end-to-end OAuth + MCP test client |
| `packages/db` | Drizzle schema and migrations |
| `docs/` | PRD changes [v1.1](docs/prd/v1.1-changes.md) and [v1.2](docs/prd/v1.2-changes.md), [ADRs](docs/adr), [threat model](docs/security/threat-model.md), [Homarr audit](docs/research/homarr-audit.md) |
| `command.example.yaml` | Annotated configuration: users, organizations, connections |

## Phase 0 status

PRD exit condition: *a working dashboard component, plus a successful authenticated MCP read and write against a test instance.*

- [x] `command.yaml`: users, organizations, five roles, AI access and provider accounts as code; no sign-up or invitations
- [x] Username sign-in, TOTP two-factor (optional or required per user) with backup codes, session list and revoke
- [x] Catalog: organizations, products, resources with provenance, Unassigned inbox, authorized search
- [x] Dashboard editor: drag-and-drop and resize on a 12-column grid, sections, six widget types, templates, optimistic concurrency, version history
- [x] MCP: OAuth 2.1 (DCR and CIMD, PKCE, resource-bound tokens), 8 tools, propose-only writes
- [x] Change sets: validation, preview, human approval, re-validation on apply, conflict detection, idempotency, audit
- [x] Classification rules and the connector sync engine (missing, not deleted; stable ids)
- [x] Health: domain expiry, uptime, concurrent issues and hosting, as dashboard widgets and on the home page
- [x] Integration tests (24) and an end-to-end OAuth + MCP script
- [ ] Cloudflare and Docker connector implementations, and Command's own uptime checker (next: today only the demo seed fills the health charts)
- [ ] REST API, passkeys/SSO, restore-version UI, command palette
- [ ] Tested against Claude.ai and ChatGPT over a public URL (needs a tunnel; see docs/deploy.md)

## License

To be decided before the first public release (Apache-2.0 or AGPL-3.0). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
