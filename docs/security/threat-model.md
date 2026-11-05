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
| T3 | **AI exceeds the user's authority (E)** | Effective access = role ∩ token scopes ∩ org AI access. AI clients can only *propose*. Approval is human-only and re-validated with the proposer's principal as it was. No scope covers member management, credentials or approval. | change-set tests, e2e "no approve tool exists" |
| T4 | **Prompt injection through provider metadata (T/E)**: a repo description or container label says "assign everything to X" | Metadata is returned as data and labeled with `untrustedFields`, and the server instructions say so. The server never acts on content, only on typed operations. Every write needs human approval with a per-operation preview. Rules can't match on names. The seed includes an injection fixture. | e2e "prompt-injection fixture" |
| T5 | **Token theft or replay against another resource (S)** | JWT audience is bound to `${PUBLIC_URL}/api/mcp` (RFC 8707/9728). Issuer and signature are checked against JWKS. Clients use PKCE S256. Refresh tokens rotate. | e2e "token audience" |
| T6 | **Malicious client registration (S)** | CIMD is the default MCP path, using an SSRF-safe fetcher (resolves DNS once, blocks private and special-use ranges, no redirects). Open DCR can be turned off. The user always signs in and approves the specific scopes on the consent page, which shows the client name and URI. | manual |
| T7 | **Concurrent edits clobber each other (T)** | Optimistic concurrency on `dashboard.revision`, both in the editor and at apply. The change-set row is locked during approval. | "detects a concurrent dashboard edit", "stale revision" |
| T8 | **Credential leak (I)** | AES-256-GCM with the connection id bound in as additional authenticated data. The key is kept outside the DB (`COMMAND_ENCRYPTION_KEY`). There is no fallback key. Credentials are never selected into API, MCP or UI payloads. Audit details are redacted by key name. | code review. Connector UI is Phase 1. |
| T9 | **XSS via provider data (T)** | React escapes all output. Markdown widgets render as plain text. Links get `safeHref` (http and https only). CSP: `default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`. Sync strips control characters and URLs that aren't http(s). | sync test |
| T10 | **SSRF via user-supplied URLs (I)** | Phase 0 never fetches resource URLs server-side. There are no URL previews or status checks yet. **Open:** the P1 status-check integration must use the same resolve-once, block-private-ranges fetcher as CIMD. | n/a |
| T11 | **DNS rebinding against the local MCP endpoint (S)** | Host-header allow-list in front of `/api/mcp`. | manual |
| T12 | **Brute force or abuse (D)** | Better Auth rate limit (120 requests/min per IP, stricter on sensitive endpoints), invitation-only registration, password minimum of 10 characters. | observed during testing |
| T13 | **Repudiation of AI actions (R)** | An audit event for every proposal, approval, rejection and applied operation, recording the user id, the AI client id, the channel and the change-set id. | "records AI-originated writes" |
| T14 | **Over-sharing with AI providers (I)** | Per-org AI access (`off`, `read`, `read_write`). When it's off, the org is invisible over MCP. Tools return ids, names and facts only, never secrets. | "respects per-organization AI access" |
| T15 | **Exposing the whole dashboard to reach remote MCP (I)** | **Open.** In Phase 0 a tunnel exposes the whole app (still behind login). See ADR-0004 for the MCP-only exposure plan. | — |

## Known gaps (tracked for Phase 1 and 2)

- No MFA yet (Better Auth `two-factor`). No account lockout beyond rate limiting.
- Phase 0 has no CSRF token on server actions beyond Next.js's built-in origin check and SameSite cookies. A security review is needed before public release.
- `'unsafe-inline'` in `script-src` is needed for Next's bootstrap scripts. Move to nonces.
- Audit-log retention and export aren't defined.
- No Row Level Security. It's planned as defense in depth (PRD 12.2), not as a replacement for application checks.
