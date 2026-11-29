/**
 * Connector contract and sync engine (PRD 11.5, 10.3, 10.4).
 *
 * Connectors report facts: what exists, its status, and stable provider ids.
 * They never decide ownership. That's the job of rules, the AI and humans
 * (ADR-0006). The engine:
 *   - upserts by (connectionId, externalId), so ids survive renames and refreshes
 *   - never deletes: resources that vanish are marked "missing" and keep their
 *     assignments and dashboard references, and they come back if they reappear
 *   - treats every string from the provider as untrusted, so it strips control
 *     characters and caps lengths
 *   - runs classification rules for the connection after each sync
 */
import { and, eq, inArray, notInArray } from "drizzle-orm";
import { z } from "zod";
import { newId, schema, type Database } from "@command/db";
import { recordAudit } from "./audit";
import { providerMetadata, readResourceDetails, withDetails } from "./resource-details";
import { runRules } from "./rules";
import type { ResourceType } from "./widgets";

export type DiscoveredResource = {
  externalId: string;
  type: ResourceType;
  displayName: string;
  url?: string;
  description?: string;
  /** Provider facts, namespaced by provider, e.g. { docker: { host, labels } }. */
  metadata: Record<string, unknown>;
  /** When it lapses, if the provider knows: a domain's registration expiry, a certificate's notAfter. */
  expiresAt?: Date;
  /** Where it runs. Falls back to the connection's `config.hosting` from command.yaml. */
  hosting?: { provider?: string; region?: string };
};

function connectionHosting(config: unknown): { provider?: string; region?: string } {
  const h = (config as { hosting?: { provider?: unknown; region?: unknown } } | null)?.hosting;
  return { provider: typeof h?.provider === "string" ? h.provider : undefined, region: typeof h?.region === "string" ? h.region : undefined };
}

export interface Connector<Config = unknown, Secret = unknown> {
  provider: "docker" | "cloudflare";
  displayName: string;
  /** Settings that aren't secret, e.g. a Docker endpoint or Cloudflare account id. */
  configSchema: z.ZodType<Config>;
  /** Credential payload. It's stored encrypted and never returned to clients. */
  secretSchema: z.ZodType<Secret>;
  /** Least-privilege permissions to ask the user for, e.g. "Zone:Read". */
  requiredPermissions: string[];
  resourceTypes: ResourceType[];
  /** Lower bound between scheduled syncs, to respect provider rate limits. */
  minSyncIntervalSeconds: number;
  /** Whether the provider can scope a credential to some resources (PRD 11.5). */
  supportsResourceFiltering: boolean;
  validateConnection(config: Config, secret: Secret, signal?: AbortSignal): Promise<{ ok: true } | { ok: false; error: string }>;
  listResources(config: Config, secret: Secret, signal?: AbortSignal): AsyncIterable<DiscoveredResource>;
}

const MAX_TEXT = 500;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

function cleanText(value: unknown, max = MAX_TEXT): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value.replace(CONTROL, "").trim();
  return cleaned ? cleaned.slice(0, max) : undefined;
}

function cleanMetadata(value: unknown, depth = 0): unknown {
  if (depth > 5) return undefined;
  if (typeof value === "string") return cleanText(value, 1000);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value)) return value.slice(0, 100).map((v) => cleanMetadata(v, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .slice(0, 200)
        .map(([k, v]) => [cleanText(k, 200) ?? "_", cleanMetadata(v, depth + 1)]),
    );
  }
  return undefined;
}

function cleanUrl(value: string | undefined) {
  if (!value) return undefined;
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString().slice(0, 2048) : undefined;
  } catch {
    return undefined;
  }
}

export type SyncResult = { created: number; updated: number; missing: number; restored: number; assignedByRules: number };

export async function syncConnection(db: Database, connectionId: string, discovered: DiscoveredResource[]): Promise<SyncResult> {
  const now = new Date();
  const seen = new Map<string, DiscoveredResource>();
  for (const d of discovered) {
    const externalId = cleanText(d.externalId, 300);
    if (externalId) seen.set(externalId, d); // Duplicate events collapse to one resource.
  }

  return db.transaction(async (tx) => {
    const [conn] = await tx.select().from(schema.connection).where(eq(schema.connection.id, connectionId)).for("update");
    if (!conn) throw new Error(`Connection ${connectionId} not found`);

    const existing = seen.size
      ? await tx
          .select({ id: schema.resource.id, externalId: schema.resource.externalId, status: schema.resource.status, metadata: schema.resource.metadata })
          .from(schema.resource)
          .where(and(eq(schema.resource.connectionId, connectionId), inArray(schema.resource.externalId, [...seen.keys()])))
      : [];
    const byExternal = new Map(existing.map((e) => [e.externalId!, e]));
    const result: SyncResult = { created: 0, updated: 0, missing: 0, restored: 0, assignedByRules: 0 };
    const fallbackHosting = connectionHosting(conn.config);

    for (const [externalId, d] of seen) {
      const facts = {
        type: d.type,
        displayName: cleanText(d.displayName, 120) ?? externalId,
        url: cleanUrl(d.url) ?? null,
        description: cleanText(d.description) ?? null,
        // The "manual" key is a person's own details. A provider can never set it.
        metadata: providerMetadata((cleanMetadata(d.metadata) as Record<string, unknown>) ?? {}),
        expiresAt: d.expiresAt && !Number.isNaN(d.expiresAt.getTime()) ? d.expiresAt : null,
        hostingProvider: cleanText(d.hosting?.provider ?? fallbackHosting.provider, 80) ?? null,
        hostingRegion: cleanText(d.hosting?.region ?? fallbackHosting.region, 80) ?? null,
        lastSyncedAt: now,
        status: "active" as const,
        updatedAt: now,
      };
      const prior = byExternal.get(externalId);
      if (prior) {
        // Facts are refreshed. Ownership (organization, product, assignedVia) is never touched here.
        await tx
          .update(schema.resource)
          .set({ ...facts, metadata: withDetails(facts.metadata, readResourceDetails(prior.metadata)) })
          .where(eq(schema.resource.id, prior.id));
        result.updated++;
        if (prior.status === "missing") result.restored++;
      } else {
        await tx.insert(schema.resource).values({ id: newId("resource"), ...facts, source: "connector", connectionId, externalId, createdVia: "system" });
        result.created++;
      }
    }

    // Anything this connection reported before but not now is missing, not deleted.
    const gone = await tx
      .update(schema.resource)
      .set({ status: "missing", updatedAt: now })
      .where(
        and(
          eq(schema.resource.connectionId, connectionId),
          eq(schema.resource.status, "active"),
          seen.size ? notInArray(schema.resource.externalId, [...seen.keys()]) : undefined,
        ),
      )
      .returning({ id: schema.resource.id });
    result.missing = gone.length;

    await tx.update(schema.connection).set({ lastSyncAt: now, lastError: null }).where(eq(schema.connection.id, connectionId));
    result.assignedByRules = (await runRules(tx, { connectionId })).assigned;
    await recordAudit(tx, {
      via: "system",
      organizationId: conn.ownerOrganizationId,
      action: "connection.synced",
      targetType: "connection",
      targetId: connectionId,
      result: "success",
      details: { ...result },
    });
    return result;
  });
}
