/**
 * Cloud accounts: resources of type `account` (a login at a registrar, DNS,
 * hosting or cloud provider). Domains and servers point at them through
 * their details (registrarAccountId, dnsAccountId, hostingAccountId).
 *
 * Every lookup is filtered by visibleResourceCondition, so a person can only
 * link to, list or count accounts they can see.
 */
import { and, eq, inArray } from "drizzle-orm";
import { schema, type Database, type Tx } from "@command/db";
import { visibleResourceCondition, type AuthContext } from "./authz";
import { CommandError } from "./errors";
import { ACCOUNT_REF_KEYS, readResourceDetails, type ResourceDetails } from "./resource-details";

const r = schema.resource;

export type AccountOption = {
  id: string;
  displayName: string;
  hostingProvider: string | null;
  organizationId: string | null;
};

/** The cloud accounts a person can link a domain or server to, by name. */
export async function listAccountOptions(db: Database | Tx, ctx: AuthContext): Promise<AccountOption[]> {
  return db
    .select({ id: r.id, displayName: r.displayName, hostingProvider: r.hostingProvider, organizationId: r.organizationId })
    .from(r)
    .where(and(visibleResourceCondition(ctx), eq(r.type, "account")))
    .orderBy(r.displayName);
}

/**
 * Refuse details that point at something other than a cloud account the
 * person can see. Unknown and invisible ids get the same answer, so the error
 * never reveals what exists.
 */
export async function assertAccountRefs(db: Database | Tx, ctx: AuthContext, details: ResourceDetails, selfId?: string) {
  const ids = [...new Set(ACCOUNT_REF_KEYS.map((k) => details[k]).filter((v): v is string => typeof v === "string" && !!v))];
  if (!ids.length) return;
  if (selfId && ids.includes(selfId)) throw new CommandError("invalid", "A resource can't point at itself as its account");
  const found = await db
    .select({ id: r.id })
    .from(r)
    .where(and(visibleResourceCondition(ctx), eq(r.type, "account"), inArray(r.id, ids)));
  if (found.length !== ids.length) throw new CommandError("invalid", "Pick a cloud account from the list");
}

/** How many resources point at an account, by the role they give it. */
export type AccountHoldings = { registrar: number; dns: number; hosting: number; total: number };

/**
 * For each account id, how many visible resources point at it. Counted from
 * the visible resources' own details, so nothing hidden is counted.
 */
export async function accountHoldings(db: Database | Tx, ctx: AuthContext, accountIds: string[]): Promise<Record<string, AccountHoldings>> {
  const out: Record<string, AccountHoldings> = {};
  if (!accountIds.length) return out;
  for (const id of accountIds) out[id] = { registrar: 0, dns: 0, hosting: 0, total: 0 };
  const rows = await db
    .select({ metadata: r.metadata })
    .from(r)
    .where(and(visibleResourceCondition(ctx), inArray(r.type, ["domain", "server", "application", "website", "service"])));
  for (const row of rows) {
    const d = readResourceDetails(row.metadata);
    const seen = new Set<string>();
    const bump = (id: string | undefined, key: keyof Omit<AccountHoldings, "total">) => {
      if (!id || !out[id]) return;
      out[id][key]++;
      if (!seen.has(id)) {
        out[id].total++;
        seen.add(id);
      }
    };
    bump(d.registrarAccountId, "registrar");
    bump(d.dnsAccountId, "dns");
    bump(d.hostingAccountId, "hosting");
  }
  return out;
}
