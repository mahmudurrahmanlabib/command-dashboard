import { eq } from "drizzle-orm";
import { ArrowLeftRightIcon, BotIcon, CheckIcon, XIcon } from "lucide-react";
import { assistantName, SCOPE_DESCRIPTIONS, isMcpScope } from "@command/core";
import { getDb, schema } from "@command/db";
import { AUTH_BOX, AuthTitle, CommandMark } from "@/components/auth/auth-bits";
import { ProviderLogo, providerIconSrc } from "@/components/cmd/provider-logo";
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
  // The client's own name is untrusted text; it's only ever rendered as text.
  const clientName = client?.name || "An AI assistant";
  const known = assistantName(client?.name);
  const logo = known && providerIconSrc(known) ? known : null;
  const user = session.user as { name: string; username?: string | null };

  return (
    <div className="mx-auto flex w-full max-w-[400px] flex-col gap-4">
      <section className={AUTH_BOX} aria-labelledby="consent-h">
        <div className="flex items-center gap-3">
          {logo ? (
            <ProviderLogo name={logo} size={48} label={known ?? undefined} />
          ) : (
            <span className="grid place-items-center" style={{ width: 48, height: 48, borderRadius: 14, background: "var(--violet-soft)", color: "var(--violet-tx)" }}>
              <BotIcon className="i" style={{ width: 22, height: 22 }} aria-hidden="true" />
            </span>
          )}
          <ArrowLeftRightIcon className="i" style={{ color: "var(--faint)" }} aria-hidden="true" />
          <CommandMark size={44} />
        </div>
        <AuthTitle id="consent-h" title={`Allow ${clientName} to use Command?`}>
          It will act as <span style={{ color: "var(--text)", fontWeight: 500 }}>{user.name}</span>
          {user.username && <> (<span className="mono">{user.username}</span>)</>}, with your permissions in each organization.
        </AuthTitle>
        {client?.uri && (
          <p className="m-0 mono" style={{ fontSize: 12, color: "var(--faint)", overflowWrap: "anywhere" }}>{client.uri}</p>
        )}

        <div className="flex flex-col gap-2.5">
          <span className="lbl">It will be able to</span>
          <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
            {commandScopes.map((s) => (
              <li key={s} className="flex gap-2.5">
                <span className="grid flex-none place-items-center" style={{ width: 22, height: 22, borderRadius: "50%", background: "var(--green-soft)", color: "var(--green-tx)" }}>
                  <CheckIcon style={{ width: 13, height: 13 }} strokeWidth={2.4} aria-hidden="true" />
                </span>
                <span className="flex min-w-0 flex-col">
                  <span style={{ fontSize: 13.5 }}>{SCOPE_DESCRIPTIONS[s]}</span>
                  <span className="mono" style={{ fontSize: 11.5, color: "var(--faint)" }}>{s}</span>
                </span>
              </li>
            ))}
            {commandScopes.length === 0 && <li style={{ color: "var(--muted)", fontSize: 13.5 }}>Basic profile information only</li>}
          </ul>
        </div>
        <div className="flex flex-col gap-2.5">
          <span className="lbl">It can never</span>
          <p className="m-0 flex gap-2.5" style={{ fontSize: 13.5, color: "var(--muted)" }}>
            <span className="grid flex-none place-items-center" style={{ width: 22, height: 22, borderRadius: "50%", background: "var(--card2)", color: "var(--muted)" }}>
              <XIcon style={{ width: 13, height: 13 }} strokeWidth={2.4} aria-hidden="true" />
            </span>
            See credentials, change members or permissions, or approve its own changes. You approve what it proposes, in Review.{commandScopes.includes("content:write") && " Only the content calendar changes without your approval, and you can undo each change there."}
          </p>
        </div>
        <ConsentForm />
        <p className="m-0 text-center" style={{ fontSize: 12.5, color: "var(--faint)" }}>You can turn AI access off per organization in Settings.</p>
      </section>
    </div>
  );
}
