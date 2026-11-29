/**
 * Cloudflare: every zone the token can read becomes a domain resource with
 * its account as provider facts (rules can match cloudflare.accountId), and
 * the registration expiry for domains registered with Cloudflare Registrar.
 * DNS administration stays in Cloudflare.
 */
import { z } from "zod";
import { ConnectorError, type ConnectorContext, type ConnectorDefinition, type DiscoveredResource } from "../connectors";
import { HttpError } from "../safe-fetch";

const API = "https://api.cloudflare.com/client/v4";

const config = z
  .object({
    /** Only zones in these accounts. Empty: every zone the token can read. */
    accountIds: z.array(z.string().trim().min(1).max(64)).max(20).default([]),
  })
  .passthrough();
const secret = z.object({ apiToken: z.string().min(20) });
type Config = z.infer<typeof config>;
type Secret = z.infer<typeof secret>;
type Ctx = ConnectorContext<Config, Secret>;

type Envelope<T> = { success: boolean; errors?: { message?: string }[]; result: T; result_info?: { page?: number; total_pages?: number } };
type Zone = { id: string; name: string; status: string; paused: boolean; account: { id: string; name: string }; plan?: { name?: string }; name_servers?: string[] };
type RegistrarDomain = { name?: string; id?: string; expires_at?: string; auto_renew?: boolean; locked?: boolean };

async function cf<T>(ctx: Ctx, path: string): Promise<Envelope<T>> {
  try {
    const body = await ctx.http.json<Envelope<T>>({ url: `${API}${path}`, headers: { authorization: `Bearer ${ctx.secret.apiToken}` }, signal: ctx.signal });
    if (!body.success) throw new ConnectorError(`Cloudflare: ${body.errors?.[0]?.message?.slice(0, 200) ?? "request failed"}`);
    return body;
  } catch (e) {
    if (e instanceof HttpError && (e.status === 401 || e.status === 403)) throw new ConnectorError("Cloudflare rejected the API token, or it lacks Zone:Read");
    throw e;
  }
}

export const cloudflare: ConnectorDefinition<Config, Secret> = {
  provider: "cloudflare",
  displayName: "Cloudflare",
  description: "Zones as domains, with registration expiry for domains on Cloudflare Registrar.",
  category: "infrastructure",
  logo: "cloudflare",
  docsUrl: "https://developers.cloudflare.com/fundamentals/api/get-started/create-token/",
  auth: { kind: "token" },
  configFields: [{ key: "accountIds", label: "Only these accounts (optional)", kind: "list", help: "Cloudflare account ids, separated by commas." }],
  credentialFields: [{ key: "apiToken", label: "API token", kind: "secret", required: true, help: "Zone:Read, plus Registrar:Read for expiry dates." }],
  configSchema: config,
  secretSchema: secret,
  capabilities: ["resources"],
  requiredPermissions: ["Zone: Read", "Account Registrar: Read (for expiry dates)"],
  minSyncIntervalSeconds: 900,
  appUrl: () => "https://dash.cloudflare.com/",
  async validate(ctx) {
    await cf<{ status: string }>(ctx, "/user/tokens/verify");
    return { ok: true, detail: "Token is valid" };
  },
  async sync(ctx) {
    const zones: Zone[] = [];
    for (let page = 1; page <= 50; page++) {
      const body = await cf<Zone[]>(ctx, `/zones?per_page=50&page=${page}`);
      zones.push(...body.result);
      if (!body.result_info?.total_pages || page >= body.result_info.total_pages) break;
    }
    const wanted = ctx.config.accountIds.length ? zones.filter((z) => ctx.config.accountIds.includes(z.account.id)) : zones;
    // Registrar expiry, per account; tokens without Registrar:Read simply get no dates.
    const expiry = new Map<string, Date>();
    const registrarNotes: string[] = [];
    for (const accountId of [...new Set(wanted.map((z) => z.account.id))]) {
      try {
        const body = await cf<RegistrarDomain[]>(ctx, `/accounts/${encodeURIComponent(accountId)}/registrar/domains?per_page=100`);
        for (const d of body.result ?? []) if ((d.name ?? d.id) && d.expires_at) expiry.set((d.name ?? d.id)!.toLowerCase(), new Date(d.expires_at));
      } catch {
        registrarNotes.push(accountId);
      }
    }
    const resources: DiscoveredResource[] = wanted.map((z) => ({
      externalId: z.id,
      type: "domain",
      displayName: z.name,
      url: `https://${z.name}`,
      expiresAt: expiry.get(z.name.toLowerCase()),
      metadata: { cloudflare: { accountId: z.account.id, accountName: z.account.name, zoneStatus: z.status, paused: z.paused, plan: z.plan?.name ?? null, nameServers: z.name_servers ?? [] } },
    }));
    return { resources, state: { zones: resources.length, withExpiry: expiry.size, notes: registrarNotes.length ? ["Add Registrar:Read to the token to see expiry dates."] : [] } };
  },
};
