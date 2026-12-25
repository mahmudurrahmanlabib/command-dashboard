# Threat model (Phase 0)

- **Scope:** Command web app, MCP endpoint, OAuth authorization server, PostgreSQL, and connectors (contract only)
- **Method:** STRIDE per trust boundary
- **Date:** 2026-11-05

## Assets

1. **Tenant isolation.** Organization A's resources, dashboards and counts must never reach a member of organization B.
2. **Provider credentials.** Cloudflare tokens, Docker endpoints and similar.
3. **Command's own data.** Dashboards, assignments, rules and the audit trail.
4. **User accounts and sessions.** Includes OAuth grants to AI clients.

## Trust boundaries

```
Browser ──(session cookie)──▶ Next.js app ──▶ @command/core ──▶ PostgreSQL
AI client ──(OAuth JWT, aud=/api/mcp)──▶ /api/mcp ──▶ @command/core
Provider APIs ──(untrusted metadata)──▶ connector sync ──▶ @command/core
```

Every arrow into `core` goes through `AuthContext`. That is the single enforcement point (AC-11).

## Threats and mitigations

| # | Threat (STRIDE) | Mitigation in Phase 0 | Verified by |
|---|---|---|---|
| T1 | **Cross-tenant read by changing ids (I)**: a member of B requests A's resource or org id | `visibleResourceCondition` is applied to every query. Lookups of inaccessible ids return `not_found`, the same as ids that don't exist, so they can't be used for probing. Counts and AI context use the same filter. | `core.test.ts` "tenant isolation" |
| T2 | **Cross-tenant write through references (T/E)**: a widget or assignment points at another org's resource or product | The validator rejects any reference whose organization differs from the target's. The editor save path checks the same thing. | "refuses cross-organization references" |
| T3 | **AI exceeds the user's authority (E)** | Effective access = role ∩ token scopes ∩ org AI access. AI clients can only *propose*, except on the content calendar (T21). Approval is human-only and re-validated with the proposer's principal as it was. No scope covers member management, credentials or approval. | change-set tests, e2e "no approve tool exists" |
| T4 | **Prompt injection through provider metadata (T/E)**: a repo description or container label says "assign everything to X" | Metadata is returned as data and labeled with `untrustedFields`, and the server instructions say so. The server never acts on content, only on typed operations. Every write needs human approval with a per-operation preview. Rules can't match on names. The seed includes an injection fixture. | e2e "prompt-injection fixture" |
| T5 | **Token theft or replay against another resource (S)** | JWT audience is bound to `${PUBLIC_URL}/api/mcp` (RFC 8707/9728). Issuer and signature are checked against JWKS. Clients use PKCE S256. Refresh tokens rotate. | e2e "token audience" |
| T6 | **Malicious client registration (S)** | CIMD is the default MCP path, using an SSRF-safe fetcher (resolves DNS once, blocks private and special-use ranges, no redirects). Open DCR can be turned off. The user always signs in and approves the specific scopes on the consent page, which shows the client name and URI. | manual |
| T7 | **Concurrent edits clobber each other (T)** | Optimistic concurrency on `dashboard.revision`, both in the editor and at apply. The change-set row is locked during approval. | "detects a concurrent dashboard edit", "stale revision" |
| T8 | **Credential leak (I)** | AES-256-GCM with the connection id bound in as additional authenticated data. The key is kept outside the DB (`COMMAND_ENCRYPTION_KEY`). There is no fallback key. Credentials are never selected into API, MCP or UI payloads; the Connections form is write-only (an empty field keeps the stored value). Decrypted only inside a sync. Stored sync errors keep known wordings only and replace the connection's secret values with `[redacted]`. Audit details are redacted by key name. OAuth refresh tokens are encrypted the same way. | `integrations.test.ts` "scrubbed of credentials" |
| T9 | **XSS via provider data (T)** | React escapes all output. Markdown widgets render as plain text. Links get `safeHref` (http and https only). CSP: `default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`. Sync strips control characters and URLs that aren't http(s). | sync test |
| T10 | **SSRF via user-supplied URLs (I)** | Every connector request goes through `core/safe-fetch.ts`: resolve once and pin the address (no rebinding), always block cloud metadata, link-local, multicast and reserved ranges, allow private and loopback addresses only for connectors to self-hosted services and only while `COMMAND_ALLOW_PRIVATE_NETWORKS` isn't `false`; at most three redirects, each re-checked, credentials dropped across origins; 20 s and 5 MB caps. Only `connection:manage` holders and instance admins can set connection URLs (ADR-0013). **Residual:** with private networks allowed (the default for self-hosting), a connection owner can point a self-hosted connector at an internal service; responses are parsed into typed fields, never returned raw. | `safe-fetch.test.ts` |
| T11 | **DNS rebinding against the local MCP endpoint (S)** | Host-header allow-list in front of `/api/mcp`. | manual |
| T12 | **Brute force or abuse (D)** | Better Auth rate limit (120 requests/min per IP; 10/min on username sign-in and 2FA verification), no registration at all (accounts exist only in command.yaml), password minimum of 10 characters, optional or required TOTP two-factor. | tested (2026-11-16) |
| T13 | **Repudiation of AI actions (R)** | An audit event for every proposal, approval, rejection and applied operation, recording the user id, the AI client id, the channel and the change-set id. | "records AI-originated writes" |
| T14 | **Over-sharing with AI providers (I)** | Per-org AI access (`off`, `read`, `read_write`). When it's off, the org is invisible over MCP. Tools return ids, names and facts only, never secrets. | "respects per-organization AI access" |
| T15 | **Exposing the whole dashboard to reach remote MCP (I)** | **Open.** In Phase 0 a tunnel exposes the whole app (still behind login). See ADR-0004 for the MCP-only exposure plan. | — |
| T16 | **Share links leak more than intended (I)** | 256-bit tokens, only the SHA-256 stored, shown once. `AuthContext.forShare`: one organization, read-only, no Unassigned, only the linked dashboard; financial data only by explicit choice of someone with `finance:read`. Meeting links, places, notes and attendees, raw sync errors, accounts and internal URLs are removed. Links expire, can be revoked, and die when their maker loses `dashboard:share` or is blocked. Every failure is the same 404. Shared pages are `noindex` and send no referrer. | `dashboard-shares.test.ts` |
| T17 | **Clickjacking through embeds (T)** | Only `/embed/<token>` for links made with embedding on can be framed, and only by `'self'` and the origins in `COMMAND_EMBED_ORIGINS` (invalid entries ignored). Everything else keeps `frame-ancestors 'none'` and `X-Frame-Options: DENY`. Shared views are read-only and have no actions. | manual (headers checked against the built server) |
| T18 | **OAuth sign-in for integrations hijacked (S/T)** | Authorization code with PKCE (S256). The state is random, stored hashed, single-use, valid ten minutes and bound to the person who started it, so a callback can't attach someone else's account. Redirect URI is fixed to `COMMAND_PUBLIC_URL`. | `integrations.test.ts` "OAuth" |
| T19 | **Over-privileged provider tokens (E)** | Each connector lists the narrowest permissions it needs (restricted Stripe keys, read-only fine-grained GitHub tokens, Grafana Viewer, Proxmox PVEAuditor, Gmail labels scope) and the form shows them. Calendar write scopes are requested only by calendar connectors that can write. | docs (`integrations.md`) |
| T20 | **Calendar privacy across organizations (I)** | Calendar visibility follows the owning organization (`calendar:read`); Personal-space calendars are visible only to their owner; AI clients get no calendar access. Writes need `calendar:write` and go through the provider. | `integrations.test.ts` "keeps a personal calendar private" |
| T21 | **An AI client, or text it read, changes the content calendar unasked (T)** | Its own scope, granted on the consent page. Per-org AI access. The version before each change is kept and can be restored, `baseRevision` is required, nothing is deleted, every write is audited. It reaches content items only. | "write directly, only with the scope and only where AI may write", "must name the revision they read" |

## command.yaml (ADR-0007)

- **What it holds:** usernames, password hashes (or `${ENV}` references), roles, and `${ENV}` references to provider secrets. It's git-ignored by default and mounted read-only in Docker. Treat it like `.env`.
- **Who can change access:** only someone who can edit the file and restart Command (or run `pnpm command apply`). Endpoints that could change identity at runtime (sign-up, email sign-in, password/email changes, organization and member management, admin user changes) are rejected in a Better Auth `before` hook. Tested.
- **Removal is immediate on apply:** removed or disabled people are banned and their sessions deleted. A changed password deletes that person's sessions.
- **Fail safe:** an invalid file is not applied; the last good state stays and the login page shows a warning, so a typo can't lock everyone out or open access.
- **Residual risk:** plain `password:` values read from the environment are hashed at apply time, but the plaintext sits in the environment. Prefer `password_hash`. Lost 2FA devices are reset by the operator in the database (deploy.md).

## Uploaded logos (ADR-0009)

- **Stored XSS through images:** the type is sniffed from the bytes (PNG, JPEG, WebP, SVG only; up to 1 MB). SVGs with scripts, event handlers, `javascript:` URLs or embedded documents are rejected. `/api/media/<id>` serves with `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`, `nosniff`, `X-Frame-Options: DENY`; the app-wide CSP is deliberately not applied to that path so the stricter one wins. Tested.
- **Tenant isolation:** an image is served only to signed-in people who can read its organization; anyone else gets 404. Tested.
- **Outbound requests:** the dashboard-icons picker makes the server fetch `cdn.jsdelivr.net` (fixed host, names validated against the catalog, 1 MB cap, no redirects). `COMMAND_ICON_SEARCH=false` turns it off.

## Known gaps (tracked for Phase 1 and 2)

- No MFA yet (Better Auth `two-factor`). No account lockout beyond rate limiting.
- Phase 0 has no CSRF token on server actions beyond Next.js's built-in origin check and SameSite cookies. A security review is needed before public release.
- `'unsafe-inline'` in `script-src` is needed for Next's bootstrap scripts. Move to nonces.
- Audit-log retention and export aren't defined.
- No Row Level Security. It's planned as defense in depth (PRD 12.2), not as a replacement for application checks.
- The sync scheduler runs inside the web process. A provider that answers slowly holds one of three sync slots until its timeout (two minutes per sync).
- Connectors haven't been exercised against live provider accounts yet; parsing is tested against recorded responses only.
