import { eq } from "drizzle-orm";
import { TriangleAlertIcon } from "lucide-react";
import { listOrganizations, SCOPE_DESCRIPTIONS } from "@command/core";
import { schema } from "@command/db";
import { AiAccessSelect } from "@/components/ai-access-select";
import { CopyField } from "@/components/copy-field";
import { env } from "@/lib/env";
import { requireContext } from "@/lib/session";

export const metadata = { title: "Connect your AI" };

const STARTER_PROMPT = `Organize everything I have in Command.
Start with get_organizing_context, then look at my unassigned resources.
Put each one in the right organization and product only when its provider facts (account, host, labels) support it, and explain why.
Where several resources share a stable fact, create a rule instead of one-off assignments.
Then propose a clean overview dashboard for each organization.
Leave anything uncertain unassigned and tell me what you weren't sure about.`;

export default async function ConnectAiPage() {
  const { ctx, db } = await requireContext();
  const orgs = await listOrganizations(db, ctx);
  const consents = await db
    .select({ clientId: schema.oauthConsent.clientId, scopes: schema.oauthConsent.scopes, createdAt: schema.oauthConsent.createdAt, name: schema.oauthClient.name })
    .from(schema.oauthConsent)
    .leftJoin(schema.oauthClient, eq(schema.oauthClient.clientId, schema.oauthConsent.clientId))
    .where(eq(schema.oauthConsent.userId, ctx.principal.userId));
  const isLocal = /^http:\/\/(localhost|127\.0\.0\.1)/.test(env.publicUrl);

  return (
    <div className="grid max-w-3xl gap-10">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Connect your AI</h1>
        <p className="mt-1 text-muted-foreground">
          Let Claude, ChatGPT or any other MCP client read your catalog and propose how to organize it. It acts as you, with your permissions, and nothing changes until you approve it in your Inbox.
        </p>
      </header>

      {!env.mcpEnabled ? (
        <p className="rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm">The MCP server is turned off on this instance (COMMAND_MCP_ENABLED=false).</p>
      ) : (
        <section className="grid gap-3">
          <h2 className="font-medium">1. Add Command as a connector</h2>
          <CopyField value={env.mcpResource} />
          {isLocal && (
            <p className="flex gap-2 rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
              <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-warning" />
              <span>
                Claude.ai and ChatGPT connect from the internet, so they can't reach <code>localhost</code>. Start the tunnel profile (<code>docker compose --profile tunnel up</code>) and set <code>COMMAND_PUBLIC_URL</code> to its HTTPS address. Claude Code and other clients on this machine work as is.
              </span>
            </p>
          )}
          <div className="grid gap-4 text-sm">
            <div>
              <p className="font-medium">Claude (web, desktop, mobile)</p>
              <p className="text-muted-foreground">Settings → Connectors → Add custom connector → paste the URL above → Connect. You'll sign in to Command and choose what to allow.</p>
            </div>
            <div>
              <p className="font-medium">ChatGPT</p>
              <p className="text-muted-foreground">Settings → Apps &amp; Connectors → Advanced → Developer mode → Create → paste the URL above, OAuth authentication. Availability depends on your ChatGPT plan.</p>
            </div>
            <div className="grid gap-2">
              <p className="font-medium">Claude Code</p>
              <CopyField value={`claude mcp add --transport http command ${env.mcpResource}`} />
            </div>
          </div>
        </section>
      )}

      <section className="grid gap-3">
        <h2 className="font-medium">2. Ask it to organize</h2>
        <CopyField value={STARTER_PROMPT} multiline />
      </section>

      <section className="grid gap-3">
        <h2 className="font-medium">What your AI can do</h2>
        <ul className="grid gap-1 text-sm text-muted-foreground">
          {Object.entries(SCOPE_DESCRIPTIONS).map(([scope, desc]) => (
            <li key={scope}><code className="text-xs text-foreground">{scope}</code>: {desc}</li>
          ))}
          <li>It can never see credentials, change members or permissions, or approve its own proposals.</li>
        </ul>
      </section>

      <section className="grid gap-3">
        <h2 className="font-medium">AI access per organization</h2>
        <ul className="divide-y rounded-xl border bg-card">
          {orgs.map((o) => (
            <li key={o.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
              <span className="font-medium">{o.name}</span>
              <AiAccessSelect organizationId={o.id} value={o.aiAccess} disabled={!ctx.can("member:manage", o.id)} />
            </li>
          ))}
          {orgs.length === 0 && <li className="px-4 py-3 text-sm text-muted-foreground">No organizations yet.</li>}
        </ul>
      </section>

      <section className="grid gap-3">
        <h2 className="font-medium">Connected AI clients</h2>
        {consents.length ? (
          <ul className="divide-y rounded-xl border bg-card">
            {consents.map((c) => (
              <li key={c.clientId} className="px-4 py-3 text-sm">
                <div className="font-medium">{c.name ?? c.clientId}</div>
                <div className="text-xs text-muted-foreground">Allowed {c.createdAt.toLocaleDateString()} · {(c.scopes ?? []).filter((s: string) => s.includes(":")).join(", ")}</div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No AI client has connected yet.</p>
        )}
      </section>
    </div>
  );
}
