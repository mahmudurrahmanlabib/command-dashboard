/**
 * Integration health: every connection the viewer can see, whether it's
 * syncing, failing, stale or off, for the Connections page, the Home
 * "needs attention" list and the integrations widget. One failing
 * integration never hides the others.
 */
import { and, eq, type SQL } from "drizzle-orm";
import { schema, type Tx } from "@command/db";
import type { AuthContext } from "./authz";
import { getConnector } from "./connector-registry";
import type { ConnectorCategory } from "./connectors";
import { visibleConnectionCondition } from "./overview";

export type IntegrationStatus = "healthy" | "failing" | "stale" | "waiting" | "off" | "no_connector";

export type IntegrationView = {
  connectionId: string;
  name: string;
  provider: string;
  providerName: string;
  category: ConnectorCategory | "other";
  organizationId: string | null;
  status: IntegrationStatus;
  enabled: boolean;
  lastSyncAt: Date | null;
  lastError: string | null;
  lastSyncDurationMs: number | null;
  manageable: boolean;
};

export function integrationStatus(c: { enabled: boolean; lastError: string | null; lastSyncAt: Date | null; provider: string }, now = Date.now()): IntegrationStatus {
  const def = getConnector(c.provider);
  if (!c.enabled) return "off";
  if (!def) return "no_connector";
  if (c.lastError) return "failing";
  if (!c.lastSyncAt) return "waiting";
  // Stale: no successful sync in four intervals (and at least an hour).
  const staleAfter = Math.max(3_600_000, def.minSyncIntervalSeconds * 4000);
  return now - c.lastSyncAt.getTime() > staleAfter ? "stale" : "healthy";
}

export async function listIntegrations(db: Tx, ctx: AuthContext, opts: { organizationId?: string; category?: ConnectorCategory } = {}): Promise<IntegrationView[]> {
  const conditions: (SQL | undefined)[] = [visibleConnectionCondition(ctx), opts.organizationId ? eq(schema.connection.ownerOrganizationId, opts.organizationId) : undefined];
  const rows = await db.select().from(schema.connection).where(and(...conditions)).orderBy(schema.connection.name);
  return rows
    .map((c) => {
      const def = getConnector(c.provider);
      return {
        connectionId: c.id,
        name: c.name,
        provider: c.provider,
        providerName: def?.displayName ?? c.provider,
        category: def?.category ?? ("other" as const),
        organizationId: c.ownerOrganizationId,
        status: integrationStatus(c),
        enabled: c.enabled,
        lastSyncAt: c.lastSyncAt,
        lastError: c.lastError,
        lastSyncDurationMs: c.lastSyncDurationMs,
        manageable: ctx.canManageConnection(c.id),
      };
    })
    .filter((c) => !opts.category || c.category === opts.category);
}
