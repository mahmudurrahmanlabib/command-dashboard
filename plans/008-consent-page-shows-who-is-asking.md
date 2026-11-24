# Plan 008: The consent page shows who is really asking and where the grant goes

> **Executor instructions**: Read `plans/EXECUTOR.md` first, then follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the next step. If anything in the
> "STOP conditions" section occurs, stop and report; do not improvise. When done, update the status row for this
> plan in `plans/README.md`.
>
> **Drift check (run first)**:
> `git diff --stat 4ed936b..HEAD -- "apps/web/src/app/(auth)/consent" apps/web/src/components/cmd/provider-logo.tsx "apps/web/src/app/(app)/settings/ai-clients.ts" packages/core/src/overview.ts packages/core/src/organize.ts packages/core/src/catalog-views.ts packages/core/src/admin.ts`
> If any of these changed since this plan was written, compare the "Current state" excerpts against the live code
> (match by content, not line number). A real mismatch is a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S–M
- **Risk**: LOW (display only; no change to who may connect)
- **Depends on**: none
- **Category**: security
- **Planned at**: commit `4ed936b`, 2026-11-20

## Why this matters

When an AI client asks to connect, Command shows a consent page: "Allow X to use Command?". Today the brand logo
on that page is chosen from the name the client gave itself: any client whose name contains "claude" gets the
Claude logo, and "chatgpt" or "openai" gets the ChatGPT logo. Client registration is open by default (Claude.ai
and ChatGPT need it), so anyone on the internet can register a client with such a name. The page also prints the
web address the client claims as its own, and says nothing about where the authorization actually goes. A person
who clicks Allow has been shown a trusted logo for an unknown party. The same name-to-logo shortcut puts those
logos next to proposals in Review. After this plan a brand logo appears only for a client whose identity Command
verified, every other client is plainly marked unverified, and the page names the hosts the grant returns to.

## Current state

**The consent page** `apps/web/src/app/(auth)/consent/page.tsx:15-24` reads the client row itself and derives the
logo from its name:

```tsx
const clientId = params.client_id ?? "";
const [client] = clientId
  ? await getDb().select({ name: schema.oauthClient.name, uri: schema.oauthClient.uri }).from(schema.oauthClient).where(eq(schema.oauthClient.clientId, clientId))
  : [];
…
// The client's own name is untrusted text; it's only ever rendered as text.
const clientName = client?.name || "An AI assistant";
const known = assistantName(client?.name);
const logo = known && providerIconSrc(known) ? known : null;
```

and at `:45-47` prints `client.uri` in a `<p className="m-0 mono" …>`. Classes the page already uses and you may
reuse: `AUTH_BOX` and `AuthTitle` (from `@/components/auth/auth-bits`), `.lbl` (small label), `.mono`, `.i`
(icon), and from `globals.css` the chip family `.chip`, `.chip.warn` (amber), `.chip.ok` (green), `.chip.xs`.

**The name-to-brand shortcut** `packages/core/src/overview.ts:52-69`:

```ts
/** Names of OAuth clients by client id, so a change set can say "Claude" instead of an id. */
export async function clientNames(db: Tx, clientIds: string[]): Promise<Map<string, string>> {
  …
    .select({ clientId: schema.oauthClient.clientId, name: schema.oauthClient.name })
  …
  return new Map(rows.map((r) => [r.clientId, r.name ?? r.clientId]));
}

/** A friendly assistant name from an OAuth client name ("Claude Desktop" → "Claude"). */
export function assistantName(clientName: string | null | undefined): string | null {
  if (!clientName) return null;
  const n = clientName.toLowerCase();
  if (n.includes("claude")) return "Claude";
  if (n.includes("chatgpt") || n.includes("openai")) return "ChatGPT";
  return clientName;
}
```

`assistantName` is called in exactly these places (verified by grep): `overview.ts:78` (`toPendingProposal`),
`organize.ts:228-231` (`proposerLabel`), `catalog-views.ts:146`, `admin.ts:478`,
`apps/web/src/app/(app)/settings/ai-clients.ts:14`, and the consent page. Each core site has the form
`assistantName(raw) ?? "Your AI"`, where `raw` came out of the `clientNames` map.

**How a label becomes a logo.** About fifteen UI sites pass that string to
`apps/web/src/components/cmd/provider-logo.tsx` (`ProviderLogo name={…}`, `providerIconSrc(…)`): the sidebar's
pending card, the Today strip, the proposal card's `AssistantAvatar`, the resource and product history, Settings.
`providerIconSrc` (`:38-43`) is deliberately fuzzy: it lowercases, turns spaces into dashes, and tries the whole
key, the key without dashes, and **the first dash-separated word**. So "Claude Desktop" or "claude helper"
resolves to the Claude icon. The app's own pages also call it with the literals `"claude"` and `"chatgpt"`.

**What Command can verify from stored data.** `oauthClient` (`packages/db/src/schema/auth.ts:174-219`) has
`clientId`, `clientDiscoveryId`, `name`, `uri`, `redirectUris` (text array, not null). In the installed packages:

- A client registered through a **client metadata document** is stored with `clientId` equal to the https URL the
  document was fetched from and `clientDiscoveryId: "cimd"`
  (`@better-auth/cimd/dist/index.mjs`: `const CIMD_CLIENT_DISCOVERY_ID = "cimd"`, `persistMetadataDocumentClient`
  passes `clientId: clientIdUrl, clientDiscoveryId: CIMD_CLIENT_DISCOVERY_ID`; the document must itself state the
  same URL as its `client_id`, and it is fetched over https from a public address).
- A **self-registered** client (dynamic registration) gets a random 32-letter `clientId` and
  `clientDiscoveryId: null` (`@better-auth/oauth-provider/dist/authorize-*.mjs`:
  `schema.clientDiscoveryId = input.registrationSource === "clientMetadataDocument" ? input.clientDiscoveryId : null`).

So "verified" is decidable: `clientDiscoveryId === "cimd"` and the host of `clientId` is on an allow-list. A
self-registered client can choose its name and its `uri` but cannot obtain that pair.

**Decision already made (README D2):** brand logos only for metadata-URL clients whose host is `claude.ai`,
`chatgpt.com` or `openai.com` (or a subdomain of one). Everyone else: neutral icon, own name as text, the word
"unverified". Note for the owner: Claude Code and other clients that self-register will show as unverified. That
is accurate.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Typecheck | `pnpm typecheck` | exit 0 |
| New tests | `pnpm --filter @command/core exec vitest run test/assistant-identity.test.ts` | all pass |
| All core tests | `pnpm test` | `69 passed` plus your new tests |

## Scope

**In scope** (the only files you should modify):
- `packages/core/src/overview.ts` (`clientNames`, `assistantName`, `toPendingProposal`, new helpers)
- `packages/core/src/organize.ts` (`proposerLabel` and its import)
- `packages/core/src/catalog-views.ts` (the one `assistantName` call and its import)
- `packages/core/src/admin.ts` (the one `assistantName` call and its import)
- `apps/web/src/app/(auth)/consent/page.tsx`
- `apps/web/src/app/(app)/settings/ai-clients.ts`
- `apps/web/src/components/cmd/provider-logo.tsx` (`providerIconSrc` only)
- `packages/core/test/assistant-identity.test.ts` (create)

**Out of scope** (do NOT touch):
- The other UI sites that draw `ProviderLogo` from a label. They need no change: step 3 fixes the one function
  they all call.
- `apps/web/src/lib/auth-plugins.ts`: do not turn off dynamic registration or change the CIMD options.
- `consent-form.tsx` and the Allow / Deny flow.
- The change-set queries in `catalog-views.ts`, `organize.ts` and `admin.ts` (plan 012 rewrites them).

## Git workflow

- Branch: `improve/008-consent-page-shows-who-is-asking`, from `improve/integration`.
- One plain sentence per commit, for example:
  `Brand logos only for verified AI clients; the consent page names where the grant goes`
- Do not push or open a pull request.

## Steps

### Step 1: Core decides identity from the stored client, not from its name

In `packages/core/src/overview.ts`, replace `assistantName` with:

```ts
export const ASSISTANT_BRANDS = ["Claude", "ChatGPT"] as const;
export type AssistantBrand = (typeof ASSISTANT_BRANDS)[number];

/** Hosts whose client metadata documents Command accepts as proof of a brand (README decision D2). */
const VERIFIED_ASSISTANT_HOSTS: Record<string, AssistantBrand> = { "claude.ai": "Claude", "chatgpt.com": "ChatGPT", "openai.com": "ChatGPT" };

type StoredClient = { clientId: string; name: string | null; clientDiscoveryId: string | null };

/** The brand of a client Command verified: registered by a metadata document served from an allow-listed host. Never from its name. */
export function assistantBrand(client: StoredClient): AssistantBrand | null

/** What to call a client in the UI. Verified: the brand. Otherwise its own name, never a string equal to a brand. */
export function assistantLabel(client: StoredClient): string
```

Rules: `assistantBrand` returns a brand only when `clientDiscoveryId === "cimd"`, `clientId` parses as a URL with
protocol `https:`, and its hostname equals an allow-listed host or ends with `"." + host`. `assistantLabel`
returns the brand when there is one; otherwise `name?.trim() || "An AI assistant"`, and if that text, compared
case-insensitively, equals a brand or its lowercase icon key (`claude`, `chatgpt`, `anthropic`, `openai`), it
returns `` `${text} (unverified)` `` so an unverified client can never carry a bare brand as its label.

Change `clientNames` to also select `clientDiscoveryId` and to return `assistantLabel(row)` as the map value
(update its doc comment: the values are display labels). Then at the four core call sites replace
`assistantName(raw) ?? "Your AI"` with `raw ?? "Your AI"` and drop `assistantName` from the imports. Delete
`assistantName`.

Add, next to these, the read the consent page needs:

```ts
/** What the consent page shows about a client. Name and uri are the client's own claims: render as text. */
export async function getConsentClient(db: Tx, clientId: string): Promise<{
  label: string; brand: AssistantBrand | null; verified: boolean; uri: string | null; redirectHosts: string[];
} | null>
```

`redirectHosts`: for each entry of `redirectUris`, `new URL(u).host`; a loopback host (`localhost`, `127.0.0.1`,
`[::1]`, with any port) becomes `"this computer"`; anything unparseable becomes the raw string cut to 80
characters; de-duplicate, keep order. `uri` is returned only when it parses as http or https.

**Verify**: `pnpm typecheck` → exit 0 for `@command/core` (the web package fails until step 2: expected).

### Step 2: The consent page and the connected-clients list use it

`apps/web/src/app/(auth)/consent/page.tsx`: replace the direct query and the `assistantName` /
`providerIconSrc` logic with `getConsentClient(getDb(), clientId)`. Remove the `drizzle-orm` and `schema`
imports. Then:

- Logo: `<ProviderLogo name={client.brand} …>` only when `client.brand` is set; otherwise the existing neutral
  `BotIcon` tile.
- Title stays `Allow ${label} to use Command?` (`label` from core, or "An AI assistant" when the client row is
  missing).
- Directly under the title add one line. Verified: `<span className="chip ok xs">Verified</span>` followed by the
  host of the client id. Not verified: `<span className="chip warn xs">Unverified</span>` followed by the text
  `Command can’t confirm who this client is. Allow it only if you just started connecting it yourself.`
- Replace the bare `client.uri` paragraph with a labeled block, using the page's existing `.lbl` + `.mono` style:
  label `After you allow, you return to`, then each of `redirectHosts` on its own line. If `uri` is set, show it
  after, labeled `It says its website is`.

`apps/web/src/app/(app)/settings/ai-clients.ts`: add `clientDiscoveryId: schema.oauthClient.clientDiscoveryId`
to the select and set `assistant: assistantBrand({ clientId: r.clientId, name: r.name, clientDiscoveryId: r.clientDiscoveryId })`.
The Settings page keeps showing `c.name` as plain text and draws a logo only when `assistant` is a brand.

**Verify**: `pnpm typecheck` → exit 0; `grep -rn "assistantName" packages apps --include='*.ts' --include='*.tsx'`
→ no matches.

### Step 3: A lookalike name can no longer resolve to an assistant logo

In `apps/web/src/components/cmd/provider-logo.tsx`, make `providerIconSrc` strict for the two assistant icons
only. Provider icons (cloudflare, docker, …) keep the fuzzy lookup.

```ts
/** Assistant logos are shown only for these exact names: core emits "Claude" / "ChatGPT" for verified clients, and the app's own pages use the lowercase keys. */
const ASSISTANT_ICONS: Record<string, string> = { Claude: "claude", ChatGPT: "chatgpt", claude: "claude", chatgpt: "chatgpt" };
const ASSISTANT_SLUGS = new Set(["claude", "chatgpt"]);
```

In `providerIconSrc`: first, if `Object.hasOwn(ASSISTANT_ICONS, name)`, return that icon (exact string, no
trimming or case folding). Otherwise run the existing lookup, and if the resulting slug is in `ASSISTANT_SLUGS`,
return `null`. Leave the `anthropic` and `openai` keys in `ICONS`; they simply stop resolving. One accepted side
effect: `appIconFor` in `components/organize/bits.tsx` no longer badges a container whose name starts with
"claude" or "chatgpt".

**Verify**: `pnpm typecheck` → exit 0, and
`grep -rn 'ProviderLogo name="' apps/web/src --include='*.tsx'` → every literal is `"claude"` or `"chatgpt"`
(lowercase), which the exact table covers. If you find another literal that maps to an assistant icon, add it to
`ASSISTANT_ICONS` and say so in your report.

### Step 4: Tests

Create `packages/core/test/assistant-identity.test.ts` (see Test plan).

**Verify**: `pnpm --filter @command/core exec vitest run test/assistant-identity.test.ts` → all pass;
`pnpm test` → all pass.

## Test plan

`packages/core/test/assistant-identity.test.ts`, modeled on `packages/core/test/overview.test.ts` (database
fixture in `beforeAll`, `pool.end()` in `afterAll`). Id prefix `aid`. Insert `schema.oauthClient` rows directly
(`id`, `clientId`, `name`, `clientDiscoveryId`, `redirectUris`).

Pure functions:
- A metadata-document client on `https://claude.ai/…` is `Claude`; on a subdomain of `openai.com` is `ChatGPT`.
- The same URL with `clientDiscoveryId: null` has no brand.
- A metadata-document client on another host named "Claude" has no brand, and its label is `Claude (unverified)`.
- A self-registered client named "Claude Desktop" has no brand and keeps the label `Claude Desktop`.
- Names `chatgpt`, `OpenAI`, `ANTHROPIC` with no brand all get the `(unverified)` suffix.
- A host that merely ends with the brand host's letters (`notclaude.ai`, `claude.ai.example.com`) has no brand.
- An `http:` metadata URL has no brand. A missing name gives `An AI assistant`.

With the database:
- `clientNames` returns the brand for the verified row and the client's own name for the others.
- `getConsentClient` returns redirect hosts de-duplicated, loopback shown as `this computer`, and `null` for an
  unknown client id.

If `pnpm --filter @command/web test` exists on your branch (plan 001 adds it), also add
`apps/web/src/components/cmd/provider-logo.test.ts`: `providerIconSrc("Claude")` and `("chatgpt")` resolve;
`("Claude Desktop")`, `("claude helper")`, `("OpenAI")`, `("anthropic")` return `null`; `("cloudflare")` and
`("Uptime Kuma")` still resolve. If the script does not exist, skip this file and say so.

## Done criteria

- [ ] `pnpm typecheck` exits 0
- [ ] `pnpm test` exits 0 with `assistant-identity.test.ts` present and at least 10 new tests passing
- [ ] `grep -rn "assistantName" packages apps --include='*.ts' --include='*.tsx'` returns nothing
- [ ] `grep -n "schema.oauthClient" "apps/web/src/app/(auth)/consent/page.tsx"` returns nothing
- [ ] `grep -c "redirectHosts" "apps/web/src/app/(auth)/consent/page.tsx"` prints at least `1`
- [ ] `grep -c "ASSISTANT_SLUGS" apps/web/src/components/cmd/provider-logo.tsx` prints at least `2`
- [ ] `git status` shows only in-scope files; `plans/README.md` status row updated

## STOP conditions

- `oauthClient` has no `clientDiscoveryId` column, or a quick read of the installed `@better-auth/cimd` shows
  metadata-document clients are no longer stored with `clientDiscoveryId: "cimd"` and the URL as `clientId`.
  Then verification cannot be decided from stored data: implement the conservative variant instead (no brand logo
  for any client, `assistantBrand` always `null`, redirect hosts and the unverified line still shown) and report it.
- A call site of `assistantName` exists that this plan does not list.
- Making step 3 work seems to need edits to more than `providerIconSrc` (for example a UI site that builds an
  icon path without calling it).

## Merge note

Plan 012 (same wave) rewrites the change-set queries in `catalog-views.ts`, `organize.ts` and `admin.ts`. Merge
**008 first**; this plan changes only the label expressions and imports in those files. Plan 021 adds a
"Disconnect" control to the connected-clients list in Settings; it reads the `assistant` field this plan redefines.

## Deploy notes

- After this ships, proposals and connected clients from self-registered clients (including Claude Code) show a
  neutral icon and their own name. Nothing about their access changes.
- Before merging, connect one real AI client and look at the consent page: it should name the return host.

## Maintenance notes

- To recognize another assistant, add its metadata-document host to `VERIFIED_ASSISTANT_HOSTS`, its brand to
  `ASSISTANT_BRANDS`, and its exact names to `ASSISTANT_ICONS`. Never add a name-based rule.
- If Claude.ai or ChatGPT start registering by metadata document under a different host, their logos disappear
  until that host is added; the consent page's "Verified" line shows the host to add.
- A reviewer should check that no string derived from a client's own name can equal a key of `ASSISTANT_ICONS`.
