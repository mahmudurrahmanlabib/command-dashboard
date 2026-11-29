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

/* Connector definitions ----------------------------------------------------- */

/**
 * An error a connector throws with a message fit for an operator ("Cloudflare rejected the
 * token"). The runtime stores its message as the connection's last error. Any other error is
 * stored only by name, so provider responses and secrets never reach the UI by accident.
 */
export class ConnectorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConnectorError";
  }
}

export type ConnectorCategory = "infrastructure" | "monitoring" | "business" | "analytics" | "calendar" | "ai" | "development" | "communication";

export const CONNECTOR_CATEGORIES: { id: ConnectorCategory; label: string }[] = [
  { id: "calendar", label: "Calendars" },
  { id: "business", label: "Business and payments" },
  { id: "analytics", label: "Analytics" },
  { id: "ai", label: "AI" },
  { id: "infrastructure", label: "Infrastructure" },
  { id: "monitoring", label: "Monitoring" },
  { id: "development", label: "Development" },
  { id: "communication", label: "Communication" },
];

/** What a connector can report. The dashboard decides how to show it. */
export type ConnectorCapability = "resources" | "health" | "metrics" | "activity" | "calendar" | "calendar_write" | "ai";

/** A field in the connection form. Secret fields are write-only and encrypted at rest. */
export type ConnectorField = {
  key: string;
  label: string;
  kind: "text" | "url" | "number" | "list" | "textarea" | "select" | "boolean" | "secret" | "secret-multiline";
  required?: boolean;
  placeholder?: string;
  help?: string;
  options?: { value: string; label: string }[];
};

export type ConnectorAuth =
  | { kind: "api_key" | "token" | "basic" | "none" }
  /** Added with "Connect", which signs in at the provider (core/oauth.ts). */
  | { kind: "oauth2"; oauthProvider: "google" | "microsoft"; scopes: string[] };

/** A resource's latest availability check, reported by a monitoring connector. */
export type DiscoveredCheck = { resourceExternalId: string; checkedAt: Date; ok: boolean; latencyMs?: number; statusCode?: number };

/** An issue that is open now. Open incidents of this connection that aren't reported again are resolved. */
export type DiscoveredIncident = { resourceExternalId: string; externalId: string; title: string; severity: "critical" | "warning" | "info"; startedAt: Date };

/** Daily values of one metric (core/metrics.ts). `day` is a UTC date, YYYY-MM-DD. */
export type DiscoveredMetric = {
  key: string;
  dimension?: string;
  label?: string;
  unit?: string;
  currency?: string;
  points: { day: string; value: number }[];
};

export type DiscoveredActivity = {
  externalId: string;
  kind: string;
  title: string;
  detail?: string;
  url?: string;
  actor?: string;
  amount?: number;
  currency?: string;
  occurredAt: Date;
  /** Ties the item to one of this connection's resources (a repository, an agent). */
  resourceExternalId?: string;
  metadata?: Record<string, unknown>;
};

export type DiscoveredEvent = {
  externalId: string;
  icalUid?: string;
  seriesId?: string;
  source?: "event" | "booking";
  title: string;
  description?: string;
  location?: string;
  htmlUrl?: string;
  meetingUrl?: string;
  status: "confirmed" | "tentative" | "cancelled";
  startsAt: Date;
  endsAt: Date;
  allDay?: boolean;
  /** YYYY-MM-DD for all-day events (end exclusive). */
  startDate?: string;
  endDate?: string;
  timeZone?: string;
  busy?: boolean;
  organizerEmail?: string;
  organizerName?: string;
  attendees?: { email?: string; name?: string; response?: string; self?: boolean; organizer?: boolean }[];
  selfResponse?: string;
  updatedAt?: Date;
  metadata?: Record<string, unknown>;
};

export type DiscoveredCalendar = {
  externalId: string;
  name: string;
  kind?: "calendar" | "event_type" | "feed";
  description?: string;
  color?: string;
  timeZone?: string;
  primary?: boolean;
  accessRole?: "owner" | "writer" | "reader" | "freeBusyReader";
  /** Start switched off in the unified calendar (holidays, birthdays). Only applies when it first appears. */
  hiddenByDefault?: boolean;
  metadata?: Record<string, unknown>;
  /** Every event in the window. Events stored for this calendar inside the window but not listed are marked removed. */
  events: DiscoveredEvent[];
};

export type DiscoveredModel = {
  externalId: string;
  displayName?: string;
  ownedBy?: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  createdAt?: Date;
  capabilities?: Record<string, unknown>;
};

/**
 * What one sync found. Each part is applied on its own, so one bad part doesn't stop the rest.
 * Leave a part out to leave that data alone. A part that is present is complete: resources
 * not listed become missing, models not listed become missing, events not listed inside the
 * calendar window are marked removed, open incidents not listed are resolved.
 */
export type ConnectorOutput = {
  resources?: DiscoveredResource[];
  checks?: DiscoveredCheck[];
  incidents?: DiscoveredIncident[];
  metrics?: DiscoveredMetric[];
  activity?: DiscoveredActivity[];
  calendars?: { window: { from: Date; to: Date }; calendars: DiscoveredCalendar[] };
  models?: DiscoveredModel[];
  /** Non-secret facts about the account: name, which capabilities are available and why not. */
  state?: Record<string, unknown>;
};

export type ConnectorContext<Config = Record<string, unknown>, Secret = Record<string, unknown>> = {
  connectionId: string;
  connectionName: string;
  config: Config;
  secret: Secret;
  /** The only way a connector reaches the network (safe-fetch.ts). */
  http: import("./safe-fetch").HttpClient;
  signal: AbortSignal;
  now: Date;
  lastSyncAt: Date | null;
  /** Save refreshed credentials (an OAuth access token), encrypted like the rest. */
  saveSecret: (next: Secret) => Promise<void>;
};

/** A new or changed calendar event, as a person entered it in Command. */
export type CalendarEventInput = {
  title: string;
  description?: string;
  location?: string;
  allDay: boolean;
  /** Timed events: instants. All-day events: dates at UTC midnight, end exclusive. */
  startsAt: Date;
  endsAt: Date;
  timeZone: string;
  /** Unique per form submission: providers use it so a retried create never makes two events. */
  requestId?: string;
};

export type CalendarActions<Config, Secret> = {
  create?: (ctx: ConnectorContext<Config, Secret>, calendarExternalId: string, input: CalendarEventInput) => Promise<DiscoveredEvent>;
  update?: (ctx: ConnectorContext<Config, Secret>, calendarExternalId: string, eventExternalId: string, input: CalendarEventInput) => Promise<DiscoveredEvent>;
  cancel?: (ctx: ConnectorContext<Config, Secret>, calendarExternalId: string, eventExternalId: string, reason?: string) => Promise<void>;
};

/**
 * A connector: everything Command knows about one kind of provider account. Connectors report
 * facts and never decide where things belong (ADR-0006). Adding one means writing this object
 * and registering it in connector-runtime.ts; no migration, no new screen.
 */
export type ConnectorDefinition<Config = any, Secret = any> = {
  provider: string;
  displayName: string;
  description: string;
  category: ConnectorCategory;
  /** Logo key for the UI's provider logos. */
  logo?: string;
  docsUrl?: string;
  auth: ConnectorAuth;
  configFields: ConnectorField[];
  credentialFields: ConnectorField[];
  configSchema: z.ZodType<Config>;
  secretSchema: z.ZodType<Secret>;
  capabilities: ConnectorCapability[];
  /** What to grant at the provider, least privilege first, e.g. "Zone:Read". */
  requiredPermissions: string[];
  /** Lower bound between scheduled syncs, to respect provider rate limits. */
  minSyncIntervalSeconds: number;
  /** Reaches self-hosted services on private networks (LAN, localhost). */
  privateNetwork?: boolean;
  /** TLS settings derived from the connection (Docker client certificates, self-signed certificates). */
  network?: (config: Config, secret: Secret) => Omit<import("./safe-fetch").NetworkPolicy, "allowPrivate">;
  /** Where to manage the account in its own app. */
  appUrl?: (config: Config) => string | undefined;
  /** A cheap check for "Test connection". Without it, a test runs sync() and discards the result. */
  validate?: (ctx: ConnectorContext<Config, Secret>) => Promise<{ ok: true; detail?: string } | { ok: false; error: string }>;
  sync: (ctx: ConnectorContext<Config, Secret>) => Promise<ConnectorOutput>;
  calendarActions?: CalendarActions<Config, Secret>;
};

const MAX_TEXT = 500;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/** Provider text made safe to store: no control characters, trimmed, capped. */
export function cleanText(value: unknown, max = MAX_TEXT): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value.replace(CONTROL, "").trim();
  return cleaned ? cleaned.slice(0, max) : undefined;
}

export function cleanMetadata(value: unknown, depth = 0): unknown {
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

/** Only http(s) URLs survive; anything else from a provider is dropped. */
export function cleanUrl(value: string | undefined | null) {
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
