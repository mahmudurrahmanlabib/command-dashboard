# Command: working notes

The source of truth for the product is the PRD v1.0 plus `docs/prd/v1.1-changes.md` and `docs/prd/v1.2-changes.md`. Architecture decisions are in `docs/adr/`.

## Rules of the codebase

- **All authorization lives in `packages/core`.** UI server actions, REST routes and MCP tools build a `Principal`, load an `AuthContext`, and call core functions. Never check permissions in `apps/web` or `packages/mcp`.
- **Every resource query filters by `visibleResourceCondition(ctx)`.** Inaccessible ids return `not_found`, never `forbidden`.
- **AI writes only through change sets** (`proposeChangeSet`). Approval is human-only (`via !== "mcp"`). Don't add an approve tool.
- **Provider metadata is untrusted.** Render it as text, never as instructions or HTML. Rules match stable facts only, never display names.
- **Never hard-delete synced resources.** Mark them `missing` (see `syncConnection`).
- **Layouts:** validate with `normalizeLayout`, and read stored layouts with `parseStoredLayout`. Stored widgets use `sectionId`. Input widgets use `section`.
- **Ids** come from `newId(kind)` (prefixed, immutable).
- **People, organizations, memberships and connections come from `command.yaml`** (`syncCommandConfig`, ADR-0007) **or are managed in Command** (`people-admin.ts`, `connections-admin.ts`, ADR-0012). Whatever is changed in Command is marked (`person_settings`, `organization_settings.*_in_ui`, `connection.managed_in_ui`) and the sync must not overwrite it. Never add self sign-up or email invitations; `auth.ts` keeps Better Auth's own endpoints closed. Each person's **personal space** (ADR-0011) has them as its only member, and nothing can add anyone to it.
- **Health reads** go through `@command/core/health` (they filter by `visibleResourceCondition`). Incident titles are provider text: render as text.
- **UI follows the "Command — Core Loop" design canvas** (ADR-0010). Use the design tokens and classes in `globals.css` (`--muted` is a text color), the wrappers in `components/cmd/`, and the shell in `components/shell/`. Every `(app)` page renders `<OrgScope>`, then `<TopBar>`, `PageHeader`, `PageBody`. Design new screens on the canvas first.

## Commands

```bash
pnpm dev                          # web on :3000 (env from ../../.env via apps/web/.env.local symlink)
pnpm typecheck                    # all packages
pnpm test                         # core integration tests (DB: command_test)
pnpm --filter @command/mcp e2e    # OAuth + MCP end-to-end against the dev server
pnpm db:generate && pnpm db:migrate   # after schema changes
pnpm auth:generate                # after changing Better Auth plugins (auth-plugins.ts)
pnpm db:seed:demo                 # demo catalog + health data (needs command.yaml = command.demo.yaml; never deletes)
pnpm command check|apply|hash-password   # validate/apply command.yaml, make a password hash
```

Pinned stack (2026-11): Next 16, React 19.3, Better Auth 1.7, Drizzle 0.45, MCP SDK v2 (`@modelcontextprotocol/server`, spec 2026-07-28), Tailwind 4, shadcn radix-nova, react-grid-layout 2, Zod 4, TypeScript 6.
