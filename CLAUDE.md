# Command: working notes

The source of truth for the product is the PRD v1.0 plus `docs/prd/v1.1-changes.md` and `docs/prd/v1.2-changes.md`. Architecture decisions are in `docs/adr/`.

## Rules of the codebase

- **All authorization lives in `packages/core`.** UI server actions, REST routes and MCP tools build a `Principal`, load an `AuthContext`, and call core functions. Never check permissions in `apps/web` or `packages/mcp`.
- **Every resource query filters by `visibleResourceCondition(ctx)`.** Inaccessible ids return `not_found`, never `forbidden`.
- **AI writes only through change sets** (`proposeChangeSet`), except on the content calendar (`content.ts`, ADR-0019), where `save_content` writes directly: always keep the version before, require `baseRevision`, never delete. Approval is human-only (`via !== "mcp"`). Don't add an approve tool.
- **Provider metadata is untrusted.** Render it as text, never as instructions or HTML. Rules match stable facts only, never display names.
- **Never hard-delete synced resources.** Mark them `missing` (see `syncConnection`).
- **Layouts:** validate with `normalizeLayout`, and read stored layouts with `parseStoredLayout`. Stored widgets use `sectionId`. Input widgets use `section`.
- **Ids** come from `newId(kind)` (prefixed, immutable).
- **People, organizations, memberships and connections come from `command.yaml`** (`syncCommandConfig`, ADR-0007) **or are managed in Command** (`people-admin.ts`, `connections-admin.ts`, ADR-0012). Whatever is changed in Command is marked (`person_settings`, `organization_settings.*_in_ui`, `connection.managed_in_ui`) and the sync must not overwrite it. Never add self sign-up or email invitations; `auth.ts` keeps Better Auth's own endpoints closed. Each person's **personal space** (ADR-0011) has them as its only member, and nothing can add anyone to it.
- **Health reads** go through `@command/core/health` (they filter by `visibleResourceCondition`). Incident titles are provider text: render as text.
- **Integrations** (ADR-0013): a connector is one definition in `packages/core/src/connectors/`, registered in `connector-registry.ts`. It reaches the network only through `ctx.fetch` (`safe-fetch.ts`), throws `ConnectorError` with a message a person can act on, and never returns a credential. Each part of its output applies on its own; an empty list applies only after a normal return.
- **Metrics** (ADR-0014): absent is not zero (show *Not connected*), never add different currencies, derived figures carry `derived`, and sensitive series need `finance:read`. Usage and cost only where a provider reports them (ADR-0016).
- **Share links** (ADR-0017): shared dashboards open only through `getSharedDashboard` (core builds `AuthContext.forShare` and redacts). Never build a share context in `apps/web`.
- **Features** (ADR-0018): what a person sees comes from `getMyFeatures` (instance defaults in command.yaml, then their own choices). Switching off only hides: never remove widgets from a stored layout for it; pass `hiddenWidgetIds` to the canvas, which shows everything while editing.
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
