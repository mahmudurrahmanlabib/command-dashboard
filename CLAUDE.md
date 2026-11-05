# Command: working notes

The source of truth for the product is the PRD v1.0 plus `docs/prd/v1.1-changes.md`. Architecture decisions are in `docs/adr/`.

## Rules of the codebase

- **All authorization lives in `packages/core`.** UI server actions, REST routes and MCP tools build a `Principal`, load an `AuthContext`, and call core functions. Never check permissions in `apps/web` or `packages/mcp`.
- **Every resource query filters by `visibleResourceCondition(ctx)`.** Inaccessible ids return `not_found`, never `forbidden`.
- **AI writes only through change sets** (`proposeChangeSet`). Approval is human-only (`via !== "mcp"`). Don't add an approve tool.
- **Provider metadata is untrusted.** Render it as text, never as instructions or HTML. Rules match stable facts only, never display names.
- **Never hard-delete synced resources.** Mark them `missing` (see `syncConnection`).
- **Layouts:** validate with `normalizeLayout`, and read stored layouts with `parseStoredLayout`. Stored widgets use `sectionId`. Input widgets use `section`.
- **Ids** come from `newId(kind)` (prefixed, immutable).

## Commands

```bash
pnpm dev                          # web on :3000 (env from ../../.env via apps/web/.env.local symlink)
pnpm typecheck                    # all packages
pnpm test                         # core integration tests (DB: command_test)
pnpm --filter @command/mcp e2e    # OAuth + MCP end-to-end against the dev server
pnpm db:generate && pnpm db:migrate   # after schema changes
pnpm auth:generate                # after changing Better Auth plugins (auth-plugins.ts)
pnpm db:seed:demo                 # demo data on an empty DB (DEMO_* creds in .env)
```

Pinned stack (2026-11): Next 16, React 19.3, Better Auth 1.7, Drizzle 0.45, MCP SDK v2 (`@modelcontextprotocol/server`, spec 2026-07-28), Tailwind 4, shadcn radix-nova, react-grid-layout 2, Zod 4, TypeScript 6.
