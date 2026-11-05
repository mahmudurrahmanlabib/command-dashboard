import { eq } from "drizzle-orm";
import { ShieldCheckIcon } from "lucide-react";
import { SCOPE_DESCRIPTIONS, isMcpScope } from "@command/core";
import { getDb, schema } from "@command/db";
import { requireContext } from "@/lib/session";
import { ConsentForm } from "./consent-form";

export const metadata = { title: "Allow access" };

export default async function ConsentPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const { session } = await requireContext();
  const clientId = params.client_id ?? "";
  const [client] = clientId
    ? await getDb().select({ name: schema.oauthClient.name, uri: schema.oauthClient.uri }).from(schema.oauthClient).where(eq(schema.oauthClient.clientId, clientId))
    : [];
  const scopes = (params.scope ?? "").split(" ").filter(Boolean);
  const commandScopes = scopes.filter(isMcpScope);
  const clientName = client?.name || "An AI assistant";

  return (
    <div className="rounded-2xl border bg-card p-8 shadow-sm">
      <ShieldCheckIcon className="mb-4 size-8 text-brand" />
      <h1 className="text-xl font-semibold tracking-tight">Allow {clientName} to use Command?</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        It will act as <span className="font-medium text-foreground">{session.user.email}</span>, with your permissions in each organization.
        {client?.uri && <> Client: <span className="font-mono text-xs">{client.uri}</span></>}
      </p>
      <ul className="my-6 grid gap-2 text-sm">
        {commandScopes.map((s) => (
          <li key={s} className="flex gap-2"><span className="text-success">✓</span>{SCOPE_DESCRIPTIONS[s]}</li>
        ))}
        {commandScopes.length === 0 && <li className="text-muted-foreground">Basic profile information only</li>}
        <li className="flex gap-2 text-muted-foreground"><span>✕</span>It can't see credentials, manage members or approve its own changes</li>
      </ul>
      <ConsentForm />
    </div>
  );
}
