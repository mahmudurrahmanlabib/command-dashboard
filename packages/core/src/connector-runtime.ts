/**
 * Running connectors: one sync on demand ("Sync now"), scheduled syncs in the
 * web process, a dry-run "Test connection", and housekeeping.
 *
 *  - A connection fails alone. One connector's error is recorded on its own
 *    connection and never stops another connection, or another part of the
 *    same sync: resources, checks, incidents, metrics, activity, calendars
 *    and models are each applied in their own transaction.
 *  - An empty or partial listing is applied only when the connector returned
 *    without throwing. A connector that can't reach its provider throws, and
 *    nothing is marked missing (ADR-0006).
 *  - Stored errors are safe to show: a ConnectorError's message, an HTTP
 *    status and URL without its query, or only an error's name; every
 *    credential value is scrubbed out first (threat model T8).
 *  - Two server processes never sync one connection at once: a sync starts
 *    only after atomically claiming `last_sync_attempt_at`.
 */
import { and, eq, inArray, isNull, lt, or } from "drizzle-orm";
import { newId, schema, type Database, type Tx } from "@command/db";
import type { AuthContext } from "./authz";
import { applyActivity, pruneActivity } from "./activity";
import { applyModels } from "./ai";
import { recordAudit } from "./audit";
import { applyCalendars, pruneCalendarEvents } from "./calendar";
import { openConnectorContext, readCredentials, secretValues, type ConnectionRow } from "./connection-context";
import { getConnector } from "./connector-registry";
import { ConnectorError, syncConnection, type ConnectorOutput, type DiscoveredCheck, type DiscoveredIncident, type SyncResult } from "./connectors";
import { CommandError, forbidden, notFound } from "./errors";
import { applyMetrics } from "./metrics";
import { BlockedAddressError, HttpError } from "./safe-fetch";

export type SyncSummary = {
  resources?: SyncResult;
  checks?: number;
  incidents?: { opened: number; resolved: number };
  metrics?: { series: number; points: number; skipped: string[] };
  activity?: { written: number; skipped: number };
  calendars?: { calendars: number; events: number; removed: number };
  models?: { models: number; missing: number };
  durationMs: number;
  /** Parts that failed to apply; the rest were applied. */
  failedParts: string[];
};

export type SyncOutcome = { ok: true; result: SyncSummary } | { ok: false; error: string };

const DEFAULT_TIMEOUT = 120_000;
const MAX_ITEMS = 20_000;

/* Safe error messages -------------------------------------------------------------- */

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export function safeErrorMessage(error: unknown, secrets: string[] = []): string {
  let message: string;
  if (error instanceof ConnectorError || error instanceof BlockedAddressError) message = error.message;
  else if (error instanceof HttpError) message = error.status ? `${error.url} answered ${error.status}` : error.message;
  else if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError" || /timed out/i.test(error.message))) message = "Timed out waiting for the provider";
  else if (error instanceof Error && /ENOTFOUND|EAI_AGAIN/.test(error.message)) message = "The address couldn't be resolved (DNS)";
  else if (error instanceof Error && /ECONNREFUSED/.test(error.message)) message = "Connection refused. Is the service running at that address?";
  else if (error instanceof Error && /certificate|self[- ]signed|CERT_/i.test(error.message)) message = "The TLS certificate wasn't accepted. For a self-signed certificate, allow it in the connection's settings";
  else if (error instanceof Error && /ECONNRESET|socket hang up/i.test(error.message)) message = "The connection was reset by the provider";
  else message = `Sync failed: ${error instanceof Error ? error.name : "unknown error"}`;
  for (const s of secrets) message = message.split(s).join("[redacted]");
  return message.replace(CONTROL, "").slice(0, 300);
}

/* Applying the parts ---------------------------------------------------------------- */

async function resourceIdsByExternal(tx: Tx, connectionId: string, externalIds: string[]) {
  if (!externalIds.length) return new Map<string, string>();
  const rows = await tx
    .select({ id: schema.resource.id, externalId: schema.resource.externalId })
    .from(schema.resource)
    .where(and(eq(schema.resource.connectionId, connectionId), inArray(schema.resource.externalId, [...new Set(externalIds)])));
  return new Map(rows.map((r) => [r.externalId!, r.id]));
}

async function applyChecks(tx: Tx, connectionId: string, checks: DiscoveredCheck[]): Promise<number> {
  const ids = await resourceIdsByExternal(tx, connectionId, checks.map((c) => c.resourceExternalId));
  const rows = checks
    .filter((c) => ids.has(c.resourceExternalId) && c.checkedAt instanceof Date && !Number.isNaN(c.checkedAt.getTime()))
    .slice(0, 5000)
    .map((c) => ({
      id: newId("uptimeCheck"),
      resourceId: ids.get(c.resourceExternalId)!,
      checkedAt: c.checkedAt,
      ok: !!c.ok,
      latencyMs: Number.isFinite(c.latencyMs) ? Math.max(0, Math.round(c.latencyMs!)) : null,
      statusCode: Number.isInteger(c.statusCode) ? c.statusCode! : null,
      source: connectionId,
    }));
  for (let i = 0; i < rows.length; i += 500) await tx.insert(schema.uptimeCheck).values(rows.slice(i, i + 500));
  return rows.length;
}

/** The incidents a connector reports are the ones open now: new ones open, missing ones resolve. */
async function applyIncidents(tx: Tx, connectionId: string, reported: DiscoveredIncident[]): Promise<{ opened: number; resolved: number }> {
  const now = new Date();
  const ids = await resourceIdsByExternal(tx, connectionId, reported.map((i) => i.resourceExternalId));
  const open = await tx
    .select()
    .from(schema.incident)
    .where(and(eq(schema.incident.source, connectionId), eq(schema.incident.status, "open")));
  const key = (resourceId: string, externalId: string | null) => `${resourceId}|${externalId}`;
  const openKeys = new Map(open.map((o) => [key(o.resourceId, o.externalId), o]));
  const seen = new Set<string>();
  let opened = 0;
  for (const r of reported.slice(0, 500)) {
    const resourceId = ids.get(r.resourceExternalId);
    if (!resourceId) continue;
    const externalId = r.externalId.slice(0, 300);
    const k = key(resourceId, externalId);
    seen.add(k);
    if (openKeys.has(k)) continue;
    await tx.insert(schema.incident).values({
      id: newId("incident"),
      resourceId,
      title: r.title.replace(CONTROL, "").slice(0, 300) || "Issue",
      severity: r.severity,
      status: "open",
      source: connectionId,
      externalId,
      startedAt: r.startedAt instanceof Date && !Number.isNaN(r.startedAt.getTime()) ? r.startedAt : now,
    });
    opened++;
  }
  const toResolve = open.filter((o) => !seen.has(key(o.resourceId, o.externalId))).map((o) => o.id);
  if (toResolve.length) await tx.update(schema.incident).set({ status: "resolved", resolvedAt: now }).where(inArray(schema.incident.id, toResolve));
  return { opened, resolved: toResolve.length };
}

function countItems(o: ConnectorOutput) {
  return (o.resources?.length ?? 0) + (o.metrics?.reduce((n, m) => n + m.points.length, 0) ?? 0) + (o.activity?.length ?? 0) + (o.calendars?.calendars.reduce((n, c) => n + c.events.length, 0) ?? 0) + (o.models?.length ?? 0);
}

/* One sync ---------------------------------------------------------------------------- */

async function recordFailure(db: Database, row: ConnectionRow, error: unknown, secrets: string[], durationMs: number) {
  const message = safeErrorMessage(error, secrets);
  console.error(`[command] Sync of connection ${row.id} (${row.provider}) failed: ${message}`);
  await db.update(schema.connection).set({ lastError: message, lastSyncDurationMs: durationMs }).where(eq(schema.connection.id, row.id));
  await recordAudit(db, {
    via: "system",
    organizationId: row.ownerOrganizationId,
    action: "connection.sync_failed",
    targetType: "connection",
    targetId: row.id,
    result: "failed",
    details: { error: message },
  });
  return message;
}

/**
 * Sync one connection now: run its connector, then apply what it found. Provider trouble is
 * returned as `{ ok: false }` (and stored on the connection), never thrown.
 */
export async function runConnectionSync(db: Database, connectionId: string, opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<SyncOutcome> {
  const [row] = await db.select().from(schema.connection).where(eq(schema.connection.id, connectionId));
  if (!row) throw new Error(`Connection ${connectionId} not found`);
  if (!row.enabled) return { ok: false, error: "This connection is turned off" };
  const def = getConnector(row.provider);
  if (!def) return { ok: false, error: `Command has no connector for ${row.provider}` };

  const started = Date.now();
  let secrets: string[] = [];
  try {
    secrets = secretValues(readCredentials(row));
  } catch {
    // Reported by openConnectorContext below, with a clear message.
  }
  const signal = AbortSignal.any([AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT), ...(opts.signal ? [opts.signal] : [])]);
  let output: ConnectorOutput;
  try {
    const ctx = openConnectorContext(db, row, def, { signal });
    output = await def.sync(ctx);
    if (countItems(output) > MAX_ITEMS * 5) throw new ConnectorError(`The provider reported more than ${MAX_ITEMS * 5} items; narrow the connection's settings`);
  } catch (e) {
    return { ok: false, error: await recordFailure(db, row, e, secrets, Date.now() - started) };
  }

  const summary: SyncSummary = { durationMs: 0, failedParts: [] };
  const errors: string[] = [];
  const part = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      summary.failedParts.push(name);
      errors.push(`${name}: ${safeErrorMessage(e, secrets)}`);
      console.error(`[command] Applying ${name} for connection ${row.id} failed`, e);
    }
  };
  const conn = { id: row.id, ownerOrganizationId: row.ownerOrganizationId, productId: row.productId };
  if (output.resources) await part("resources", async () => void (summary.resources = await syncConnection(db, row.id, output.resources!.slice(0, MAX_ITEMS))));
  if (output.checks) await part("checks", async () => void (summary.checks = await db.transaction((tx) => applyChecks(tx, row.id, output.checks!))));
  if (output.incidents) await part("incidents", async () => void (summary.incidents = await db.transaction((tx) => applyIncidents(tx, row.id, output.incidents!))));
  if (output.metrics) await part("metrics", async () => void (summary.metrics = await db.transaction((tx) => applyMetrics(tx, conn, output.metrics!))));
  if (output.activity) await part("activity", async () => void (summary.activity = await db.transaction((tx) => applyActivity(tx, conn, output.activity!))));
  if (output.calendars) await part("calendars", async () => void (summary.calendars = await db.transaction((tx) => applyCalendars(tx, conn, output.calendars!))));
  if (output.models) await part("models", async () => void (summary.models = await db.transaction((tx) => applyModels(tx, row.id, output.models!))));

  summary.durationMs = Date.now() - started;
  const lastError = errors.length ? errors.join("; ").slice(0, 300) : null;
  await db
    .update(schema.connection)
    .set({
      lastSyncAt: new Date(),
      lastError,
      lastSyncDurationMs: summary.durationMs,
      state: { ...((output.state ?? {}) as Record<string, unknown>), lastSync: { failedParts: summary.failedParts, durationMs: summary.durationMs } },
    })
    .where(eq(schema.connection.id, row.id));
  if (!output.resources) {
    // syncConnection records its own audit event when resources are part of the sync.
    await recordAudit(db, {
      via: "system",
      organizationId: row.ownerOrganizationId,
      action: "connection.synced",
      targetType: "connection",
      targetId: row.id,
      result: errors.length ? "failed" : "success",
      details: { checks: summary.checks, incidents: summary.incidents, metrics: summary.metrics && { series: summary.metrics.series, points: summary.metrics.points }, activity: summary.activity, calendars: summary.calendars, models: summary.models, failedParts: summary.failedParts },
    });
  }
  return errors.length && summary.failedParts.length === Object.keys(output).filter((k) => k !== "state").length ? { ok: false, error: lastError! } : { ok: true, result: summary };
}

/* Claims ------------------------------------------------------------------------------ */

/** Take the right to sync a connection, if nobody attempted it since `cutoff`. */
export async function claimConnection(db: Tx, connectionId: string, cutoff: Date): Promise<boolean> {
  const rows = await db
    .update(schema.connection)
    .set({ lastSyncAttemptAt: new Date() })
    .where(and(eq(schema.connection.id, connectionId), eq(schema.connection.enabled, true), or(isNull(schema.connection.lastSyncAttemptAt), lt(schema.connection.lastSyncAttemptAt, cutoff))))
    .returning({ id: schema.connection.id });
  return rows.length > 0;
}

/* People: Sync now and Test ----------------------------------------------------------- */

async function manageable(db: Database, ctx: AuthContext, connectionId: string) {
  if (ctx.principal.via === "mcp") throw forbidden("AI clients can't run connections");
  if (!ctx.canManageConnection(connectionId)) throw notFound("Connection");
  const [row] = await db.select().from(schema.connection).where(eq(schema.connection.id, connectionId));
  if (!row) throw notFound("Connection");
  const def = getConnector(row.provider);
  if (!def) throw new CommandError("invalid", `Command can't sync ${row.provider} accounts yet`);
  return { row, def };
}

/** "Sync now": run it at once and return the outcome (failures are data, not errors). */
export async function syncConnectionNow(db: Database, ctx: AuthContext, connectionId: string): Promise<SyncOutcome> {
  const { row } = await manageable(db, ctx, connectionId);
  if (!row.enabled) throw new CommandError("invalid", "This connection is turned off. Turn it on first");
  if (!(await claimConnection(db, row.id, new Date(Date.now() - 20_000)))) {
    throw new CommandError("conflict", "It's syncing or was synced a moment ago. Try again in a minute");
  }
  await recordAudit(db, {
    actorUserId: ctx.principal.userId,
    via: ctx.principal.via,
    organizationId: row.ownerOrganizationId,
    action: "connection.sync_requested",
    targetType: "connection",
    targetId: row.id,
    result: "success",
  });
  return runConnectionSync(db, row.id);
}

/** "Test connection": check the credentials and settings without writing anything Command shows. */
export async function testConnection(db: Database, ctx: AuthContext, connectionId: string): Promise<{ ok: true; detail: string } | { ok: false; error: string }> {
  const { row, def } = await manageable(db, ctx, connectionId);
  let secrets: string[] = [];
  try {
    secrets = secretValues(readCredentials(row));
    const connector = openConnectorContext(db, row, def, { signal: AbortSignal.timeout(45_000) });
    if (def.validate) {
      const r = await def.validate(connector);
      return r.ok ? { ok: true, detail: r.detail ?? "Connected" } : { ok: false, error: safeErrorMessage(new ConnectorError(r.error), secrets) };
    }
    const out = await def.sync(connector);
    const bits = [
      out.resources ? `${out.resources.length} resources` : null,
      out.calendars ? `${out.calendars.calendars.length} calendars, ${out.calendars.calendars.reduce((n, c) => n + c.events.length, 0)} events` : null,
      out.metrics ? `${out.metrics.length} metric series` : null,
      out.activity ? `${out.activity.length} activity items` : null,
      out.models ? `${out.models.length} models` : null,
    ].filter(Boolean);
    return { ok: true, detail: bits.length ? `Found ${bits.join(", ")}` : "Connected" };
  } catch (e) {
    return { ok: false, error: safeErrorMessage(e, secrets) };
  }
}

/* Scheduler --------------------------------------------------------------------------- */

function floorSeconds(): number {
  const minutes = Number(process.env.COMMAND_SYNC_INTERVAL_MINUTES);
  return Number.isFinite(minutes) && minutes >= 1 ? Math.round(minutes * 60) : 60;
}

/** Sync every enabled connection that is due, a few at a time. Returns how many ran and failed. */
export async function runDueSyncs(db: Database, opts: { now?: Date; concurrency?: number } = {}): Promise<{ ran: number; failed: number }> {
  const now = opts.now ?? new Date();
  const rows = await db
    .select({ id: schema.connection.id, provider: schema.connection.provider, lastError: schema.connection.lastError, lastSyncAttemptAt: schema.connection.lastSyncAttemptAt })
    .from(schema.connection)
    .where(eq(schema.connection.enabled, true));
  const due: string[] = [];
  for (const r of rows) {
    const def = getConnector(r.provider);
    if (!def) continue;
    let interval = Math.max(def.minSyncIntervalSeconds, floorSeconds());
    // A failing connection waits longer between attempts.
    if (r.lastError) interval = Math.max(interval, 300);
    const cutoff = new Date(now.getTime() - interval * 1000);
    if (r.lastSyncAttemptAt && r.lastSyncAttemptAt >= cutoff) continue;
    if (await claimConnection(db, r.id, cutoff)) due.push(r.id);
  }
  let ran = 0;
  let failed = 0;
  const queue = [...due];
  const worker = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      try {
        const outcome = await runConnectionSync(db, id);
        ran++;
        if (!outcome.ok) failed++;
      } catch (e) {
        failed++;
        console.error(`[command] Sync of ${id} crashed`, e);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(opts.concurrency ?? 3, due.length)) }, worker));
  return { ran, failed };
}

/** Housekeeping: old activity, checks, removed events and expired sign-in states. */
export async function pruneOldData(db: Database) {
  await pruneActivity(db, 180);
  await pruneCalendarEvents(db, 90);
  await db.delete(schema.uptimeCheck).where(lt(schema.uptimeCheck.checkedAt, new Date(Date.now() - 90 * 86_400_000)));
  await db.delete(schema.oauthState).where(lt(schema.oauthState.expiresAt, new Date(Date.now() - 86_400_000)));
}

const globalScheduler = globalThis as unknown as { __commandScheduler?: { stop: () => void } };

/**
 * Start the in-process scheduler once per process (ADR-0001: no worker or Redis). It ticks
 * every 60 seconds, skips a tick while the last one runs, never throws, and prunes old data
 * hourly.
 */
export function startSyncScheduler(db: Database, opts: { tickMs?: number } = {}): { stop: () => void } {
  if (globalScheduler.__commandScheduler) return globalScheduler.__commandScheduler;
  let running = false;
  let lastPrune = 0;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runDueSyncs(db);
      if (Date.now() - lastPrune > 3_600_000) {
        lastPrune = Date.now();
        await pruneOldData(db);
      }
    } catch (e) {
      console.error("[command] Sync scheduler tick failed", e);
    } finally {
      running = false;
    }
  };
  const first = setTimeout(tick, 5_000);
  const timer = setInterval(tick, opts.tickMs ?? 60_000);
  first.unref?.();
  timer.unref?.();
  const handle = {
    stop: () => {
      clearTimeout(first);
      clearInterval(timer);
      delete globalScheduler.__commandScheduler;
    },
  };
  globalScheduler.__commandScheduler = handle;
  return handle;
}

/** Start a sync without waiting for it, e.g. right after an account is connected. */
export function syncInBackground(db: Database, connectionId: string) {
  void claimConnection(db, connectionId, new Date())
    .then((claimed) => (claimed ? runConnectionSync(db, connectionId) : null))
    .catch((e) => console.error(`[command] Background sync of ${connectionId} failed`, e));
}

