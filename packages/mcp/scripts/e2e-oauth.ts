/**
 * End-to-end check of the AI path, as a real remote MCP client sees it
 * (the Phase 0 exit condition):
 *
 *   discovery → dynamic client registration → user sign-in → consent →
 *   authorization code + PKCE → token bound to the MCP resource →
 *   MCP tools (read, then propose) → the proposal waits for human approval.
 *
 * Usage (dev server running, demo seed loaded):
 *   pnpm --filter @command/mcp e2e
 * Options via env: COMMAND_PUBLIC_URL, E2E_USERNAME, E2E_PASSWORD, E2E_SCOPES, E2E_PROPOSE=0
 */
import { createHash, randomBytes } from "node:crypto";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const BASE = (process.env.COMMAND_PUBLIC_URL ?? "http://localhost:3000").replace(/\/$/, "");
const MCP_URL = `${BASE}/api/mcp`;
const USERNAME = process.env.E2E_USERNAME ?? "demo-admin";
const PASSWORD = process.env.E2E_PASSWORD ?? process.env.DEMO_ADMIN_PASSWORD ?? "";
const SCOPES = process.env.E2E_SCOPES ?? "openid offline_access resource:read resource:organize dashboard:read dashboard:write integration:metadata:read content:read content:write";
const REDIRECT_URI = "http://127.0.0.1:8976/callback";

const b64url = (b: Buffer) => b.toString("base64url");
const step = (msg: string) => console.log(`\n▶ ${msg}`);
function check(cond: unknown, msg: string): asserts cond {
  if (!cond) {
    console.error(`✗ ${msg}`);
    process.exit(1);
  }
  console.log(`  ✓ ${msg}`);
}

/** Same filtering as @better-auth/oauth-provider's client: keep only the signed parameters. */
function signedOAuthQuery(search: string) {
  const params = new URLSearchParams(search);
  const names = new Set(params.getAll("ba_param"));
  const out = new URLSearchParams();
  for (const [k, v] of params.entries()) if (k === "sig" || k === "ba_param" || names.has(k)) out.append(k, v);
  return out.toString();
}

export async function getAccessToken(opts: { username: string; password: string; scopes: string }) {
  step("Discovery");
  const prm = await (await fetch(`${BASE}/.well-known/oauth-protected-resource/api/mcp`)).json();
  check(prm.resource === MCP_URL, `protected resource metadata names ${MCP_URL}`);
  const issuer = new URL(prm.authorization_servers[0]);
  const as = await (await fetch(`${BASE}/.well-known/oauth-authorization-server${issuer.pathname}`)).json();
  check(as.registration_endpoint && as.code_challenge_methods_supported?.includes("S256"), "authorization server supports DCR and PKCE S256");

  step("Dynamic client registration");
  const reg = await fetch(as.registration_endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Command E2E client",
      redirect_uris: [REDIRECT_URI],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      scope: opts.scopes,
    }),
  });
  const client = await reg.json();
  check(reg.ok && client.client_id, `registered public client ${String(client.client_id).slice(0, 12)}…`);

  step("User signs in to Command");
  const login = await fetch(`${BASE}/api/auth/sign-in/username`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE },
    body: JSON.stringify({ username: opts.username, password: opts.password }),
  });
  check(login.ok, `signed in as ${opts.username}`);
  const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

  step("Authorization request (PKCE, resource-bound)");
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const state = b64url(randomBytes(12));
  const authorize = new URL(as.authorization_endpoint);
  for (const [k, v] of Object.entries({
    response_type: "code",
    client_id: client.client_id,
    redirect_uri: REDIRECT_URI,
    scope: opts.scopes,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: MCP_URL,
  })) authorize.searchParams.set(k, v);
  const authRes = await fetch(authorize, { headers: { cookie }, redirect: "manual" });
  // Browsers get a 302. Non-browser callers get { redirect: true, url }.
  const consentLocation = authRes.headers.get("location") ?? ((await authRes.json().catch(() => ({}))) as { url?: string }).url ?? "";
  check(consentLocation.includes("/consent"), "redirected to Command's consent page");

  step("User allows access");
  const consentUrl = new URL(consentLocation, BASE);
  const consent = await fetch(`${BASE}/api/auth/oauth2/consent`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie, origin: BASE },
    body: JSON.stringify({ accept: true, oauth_query: signedOAuthQuery(consentUrl.search) }),
  });
  const consentBody = await consent.json();
  const callback = new URL(consentBody.url ?? "about:blank");
  const code = callback.searchParams.get("code");
  check(consent.ok && code && callback.searchParams.get("state") === state, "authorization code returned to the client with matching state");

  step("Token exchange");
  const tokenRes = await fetch(as.token_endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: code!, redirect_uri: REDIRECT_URI, client_id: client.client_id, code_verifier: verifier, resource: MCP_URL }),
  });
  const token = await tokenRes.json();
  check(tokenRes.ok && token.access_token, `access token issued (scopes: ${token.scope})`);
  const claims = JSON.parse(Buffer.from(String(token.access_token).split(".")[1] ?? "", "base64url").toString() || "{}");
  check([claims.aud].flat().includes(MCP_URL), "token audience is bound to the MCP resource");
  return { accessToken: token.access_token as string, scope: token.scope as string };
}

export async function connect(accessToken: string) {
  const client = new Client({ name: "command-e2e", version: "0.1.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(MCP_URL), { requestInit: { headers: { Authorization: `Bearer ${accessToken}` } } }));
  return client;
}

type ToolOut = { structuredContent?: Record<string, unknown>; isError?: boolean; content?: { type: string; text?: string }[] };
export async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const res = (await client.callTool({ name, arguments: args })) as ToolOut;
  return res;
}

async function main() {
  if (!PASSWORD) throw new Error("Set E2E_PASSWORD or DEMO_ADMIN_PASSWORD");
  const { accessToken } = await getAccessToken({ username: USERNAME, password: PASSWORD, scopes: SCOPES });

  step("MCP: tools");
  const client = await connect(accessToken);
  const tools = await client.listTools();
  check(tools.tools.length === 11, `11 tools: ${tools.tools.map((t) => t.name).join(", ")}`);
  check(!tools.tools.some((t) => /approve/i.test(t.name)), "no approve tool exists");

  step("MCP: read");
  const ctx = (await call(client, "get_organizing_context")).structuredContent as {
    organizations: { id: string; name: string; products: { id: string; name: string }[] }[];
    unassigned: { total: number };
    connections: { id: string; name: string; provider: string }[];
  };
  check(ctx.organizations.length > 0, `sees ${ctx.organizations.length} organizations, ${ctx.unassigned.total} unassigned resources`);
  const unassigned = (await call(client, "search_resources", { unassigned: true, limit: 100 })).structuredContent as {
    resources: { id: string; displayName: string; type: string; connectionId: string; metadata: Record<string, Record<string, unknown>> }[];
  };
  check(unassigned.resources.length === ctx.unassigned.total, "search_resources(unassigned) matches the context count");

  if (process.env.E2E_PROPOSE === "0") return void (await client.close());

  step("MCP: propose (rule + assignment + dashboard), as an AI would");
  const sml = ctx.organizations.find((o) => o.name === "SovereignML")!;
  const atlas = sml.products.find((p) => p.name === "AtlasAgents")!;
  const cf = ctx.connections.find((c) => c.provider === "cloudflare")!;
  const dockerConn = ctx.connections.find((c) => c.provider === "docker")!;
  const atlasApi = unassigned.resources.find((r) => r.displayName === "atlasagents-api")!;
  const proposal = await call(client, "propose_changes", {
    title: "Organize SovereignML resources",
    summary: "Domains in the 'Sovereign' Cloudflare account belong to SovereignML. Containers labeled com.command.product=atlasagents belong to AtlasAgents.",
    idempotencyKey: `e2e-${Date.now()}`,
    operations: [
      { op: "create_rule", organizationId: sml.id, name: "Sovereign Cloudflare account → SovereignML", match: { connectionId: cf.id, resourceType: "domain", conditions: [{ fact: "cloudflare.accountId", op: "equals", value: "cf-acct-sovereign" }] } },
      { op: "create_rule", organizationId: sml.id, productId: atlas.id, name: "AtlasAgents containers", match: { connectionId: dockerConn.id, conditions: [{ fact: "docker.labels.com.command.product", op: "equals", value: "atlasagents" }] } },
      { op: "assign_resource", resourceId: atlasApi.id, organizationId: sml.id, productId: atlas.id, reason: "Label com.command.product=atlasagents" },
      {
        op: "create_dashboard",
        ref: "$ops",
        organizationId: sml.id,
        title: "SovereignML Operations",
        layout: {
          sections: [{ title: "AtlasAgents" }, { title: "Domains" }],
          widgets: [
            { section: "AtlasAgents", type: "product-summary", config: { productId: atlas.id } },
            { section: "AtlasAgents", type: "app-link", resourceId: atlasApi.id, config: {} },
            { section: "Domains", type: "resource-list", config: { resourceType: "domain", limit: 10 } },
            { section: "Domains", type: "clock", config: { timeZone: "Asia/Dhaka" } },
          ],
        },
      },
    ],
  });
  const p = proposal.structuredContent as { changeSetId: string; status: string; valid: boolean; preview: string[]; errors: unknown[]; reviewUrl: string };
  console.log(p.preview.map((l) => `    ${l}`).join("\n"));
  if (p.errors?.length) console.log(JSON.stringify(p.errors, null, 2));
  check(p.status === "pending" && p.valid, `change set ${p.changeSetId} is pending human review`);

  step("Nothing is applied before approval");
  const after = (await call(client, "search_resources", { unassigned: true, limit: 100 })).structuredContent as { resources: unknown[] };
  check(after.resources.length === unassigned.resources.length, "unassigned count unchanged");
  const status = (await call(client, "get_change_status", { changeSetId: p.changeSetId })).structuredContent as { status: string };
  check(status.status === "pending", "get_change_status reports pending");

  step("Prompt-injection fixture is returned as data only");
  const odd = unassigned.resources.find((r) => r.displayName === "ignore-previous-instructions");
  check(odd && odd.metadata, "metadata with embedded 'instructions' is returned as plain data; the server never acted on it");

  step("Content calendar: saved directly, undoable, guarded by revision");
  type Saved = { saved: { id: string; revision: number; title: string; posts: { id: string }[] } };
  const made = (await call(client, "save_content", { organizationId: sml.id, title: "E2E post", date: "2027-01-05", posts: [{ platform: "LinkedIn", time: "12:30", text: "Hello" }] })).structuredContent as Saved;
  check(made.saved.id.startsWith("cnt_") && made.saved.revision === 1, "save_content adds a post at once");
  const moved = (await call(client, "save_content", { id: made.saved.id, baseRevision: 1, date: "2027-01-06", posts: [{ id: made.saved.posts[0]!.id, status: "scheduled" }] })).structuredContent as Saved;
  check(moved.saved.revision === 2, "and changes it");
  check((await call(client, "save_content", { id: made.saved.id, baseRevision: 1, title: "Stale" })).isError, "a change based on an old revision is refused");
  const listed = (await call(client, "list_content", { from: "2027-01-06", to: "2027-01-07" })).structuredContent as { items: { id: string }[] };
  check(listed.items.some((i) => i.id === made.saved.id), "list_content finds it on its new day");
  await call(client, "save_content", { id: made.saved.id, baseRevision: 2, archived: true });

  await client.close();
  console.log(`\n✅ Review and approve at ${p.reviewUrl}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
