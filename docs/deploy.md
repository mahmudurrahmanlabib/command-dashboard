# Deploying Command

## Docker Compose (recommended)

Requirements: Docker Engine with Compose v2, about 1 GB of RAM, and a browser.

```bash
git clone <this repo> command && cd command
cp .env.example .env
# Generate the two secrets:
sed -i.bak "s|^BETTER_AUTH_SECRET=.*|BETTER_AUTH_SECRET=$(openssl rand -base64 32)|; s|^COMMAND_ENCRYPTION_KEY=.*|COMMAND_ENCRYPTION_KEY=$(openssl rand -base64 32)|" .env
docker compose up -d
```

Open `http://localhost:3000`. The setup wizard creates the admin account and your organizations. Migrations run automatically on every start. `GET /api/health` reports `{ "status": "ok" }` once the database is reachable.

### Settings (`.env`)

| Variable | Purpose |
|---|---|
| `COMMAND_PUBLIC_URL` | The URL people (and AI clients) use. It must match exactly: it's the OAuth issuer and the MCP resource id. |
| `BETTER_AUTH_SECRET` | Signs sessions and tokens. |
| `COMMAND_ENCRYPTION_KEY` | Encrypts provider credentials. **Back it up separately from the database.** Without it, stored credentials can't be recovered. |
| `COMMAND_MCP_ENABLED` | `false` turns off the MCP endpoint and its OAuth discovery documents completely. |
| `COMMAND_MCP_ALLOW_DYNAMIC_REGISTRATION` | Lets MCP clients register themselves (RFC 7591). Claude.ai and ChatGPT may need this. |
| `POSTGRES_PASSWORD` | Compose only. The database password. |

## Letting remote AI clients connect

Claude.ai, Claude Desktop and ChatGPT connect from the internet, so they need a public HTTPS URL. Claude Code and other clients on the same machine can use `http://localhost:3000/api/mcp` directly.

**Option A: Cloudflare Tunnel (no open ports).**
1. Create a tunnel in the Cloudflare dashboard and route a hostname (e.g. `command.example.com`) to `http://web:3000`.
2. In `.env`, set `CLOUDFLARE_TUNNEL_TOKEN=…` and `COMMAND_PUBLIC_URL=https://command.example.com`.
3. Run `docker compose --profile tunnel up -d`.

**Option B: your own reverse proxy** (Caddy, Traefik, nginx) with TLS in front of port 3000. Set `COMMAND_PUBLIC_URL` to the HTTPS URL.

Then go to **Connect your AI** in Command and paste the MCP URL into your client's custom-connector settings.

> In Phase 0, either option exposes the whole app, which stays behind login. An MCP-only exposure mode is planned (ADR-0004).

## Backups

- **Database:** `docker compose exec db pg_dump -U command command > command-$(date +%F).sql`
- **Restore:** `docker compose exec -T db psql -U command command < command-YYYY-MM-DD.sql`
- Store `.env`, especially `COMMAND_ENCRYPTION_KEY` and `BETTER_AUTH_SECRET`, in a password manager, not next to the dump.

## Local development

```bash
pnpm install
cp .env.example .env                 # DATABASE_URL pointing at a local Postgres 16+
ln -s ../../.env apps/web/.env.local # Next.js reads env from the app directory
pnpm db:migrate
pnpm db:seed:demo                    # optional: demo orgs, plus 16 unassigned resources for the AI flow
pnpm dev                             # http://localhost:3000
pnpm test                            # integration tests (needs a command_test database)
pnpm --filter @command/mcp e2e       # OAuth + MCP end-to-end, against the running dev server
```
