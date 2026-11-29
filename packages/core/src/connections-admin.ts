/**
 * Adding, changing and removing connections (provider accounts) in Command
 * (ADR-0012). A connection changed here is marked `managed_in_ui`, and
 * command.yaml no longer changes or disables it.
 *
 * Who may: owners and admins of the owning organization (connection:manage),
 * or instance admins for a shared connection with no owner. People only.
 *
 * Credentials are write-only: they're encrypted with COMMAND_ENCRYPTION_KEY,
 * bound to the connection id, and never returned. Leaving a credential field
 * empty when editing keeps the stored value.
 *
 * Every integration in the connector registry works the same way: its
 * settings and credential fields come from its definition, and are checked
 * against its schemas before anything is saved.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { newId, schema, type Database, type Tx } from "@command/db";
import type { AuthContext } from "./authz";
import { recordAudit } from "./audit";
import { decryptSecret, encryptSecret } from "./crypto";
import { getConnector } from "./connector-registry";
import type { ConnectorDefinition } from "./connectors";
import { CommandError, forbidden, notFound } from "./errors";

const c = schema.connection;

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || undefined);

export const connectionSchema = z.object({
  /** A connector id from the registry (connector-registry.ts). */
  provider: z.string().trim().min(1).max(60),
  name: z.string().trim().min(1, "Enter a name").max(120),
  /** null = shared: its resources can go to any organization. Instance admins only. */
  organizationId: z.string().nullish().transform((v) => v || null),
  /** The product its metrics and activity belong to, in the owning organization. */
  productId: z.string().nullish().transform((v) => v || null),
  /** The connector's settings (its configFields). Never credentials. */
  config: z.record(z.string(), z.unknown()).default({}),
  hostingProvider: text(80),
  hostingRegion: text(80),
  /** Only the connector's credential fields. Empty = keep what's stored. */
  credentials: z.record(z.string(), z.string().max(20_000)).default({}),
});
export type ConnectionInput = z.input<typeof connectionSchema>;

function assertPerson(ctx: AuthContext) {
  if (ctx.principal.via === "mcp") throw forbidden("AI clients can't change connections");
}

/** May the viewer own a connection in this organization (or a shared one)? */
export function assertCanOwnConnection(ctx: AuthContext, organizationId: string | null) {
  if (organizationId) ctx.assert("connection:manage", organizationId);
  else if (!ctx.principal.isInstanceAdmin) throw forbidden("Only instance admins can manage shared connections");
}

function connectorFor(provider: string) {
  const def = getConnector(provider);
  if (!def) throw new CommandError("invalid", `Unknown integration "${provider}"`);
  return def;
}

const firstIssue = (error: z.ZodError, prefix: string) => {
  const i = error.issues[0];
  return `${prefix}${i?.path.length ? `${i.path.map(String).join(".")}: ` : ""}${i?.message ?? "invalid"}`;
};

/** A user:password inside a URL setting, hidden for display. */
const redactUserinfo = (v: string) => v.replace(/^([a-z][a-z0-9+.-]*:\/\/[^:@/]+):[^@/]*@/i, "$1:‹redacted›@");

/**
 * Normalize form values to what the connector's schema expects: "a, b" for list fields,
 * numbers and booleans from text. Unknown keys are kept (command.yaml may set them).
 */
function normalizeConfig(def: ConnectorDefinition, given: Record<string, unknown>, previous: Record<string, unknown>) {
  const out: Record<string, unknown> = { ...previous };
  for (const f of def.configFields) {
    if (!(f.key in given)) continue;
    const v = given[f.key];
    if (v === undefined || v === null || v === "") {
      delete out[f.key];
      continue;
    }
    if (typeof v === "string" && v.includes("‹redacted›")) continue; // unchanged, keep the stored value
    if (f.kind === "list") out[f.key] = Array.isArray(v) ? v : String(v).split(/[\s,]+/).filter(Boolean);
    else if (f.kind === "number") out[f.key] = Number(v);
    else if (f.kind === "boolean") out[f.key] = v === true || v === "true" || v === "on";
    else out[f.key] = typeof v === "string" ? v.trim() : v;
  }
  return out;
}

function withHosting(config: Record<string, unknown>, data: z.output<typeof connectionSchema>) {
  const { hosting: _h, ...rest } = config;
  return data.hostingProvider || data.hostingRegion ? { ...rest, hosting: { provider: data.hostingProvider, region: data.hostingRegion } } : rest;
}

function cleanCredentials(def: ConnectorDefinition, given: Record<string, string>) {
  const allowed = def.credentialFields.map((f) => f.key);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(given)) {
    if (!allowed.includes(k)) throw new CommandError("invalid", `Unknown credential "${k}" for ${def.displayName}`);
    if (v.trim()) out[k] = v.trim();
  }
  return out;
}

async function checkProduct(db: Tx, organizationId: string | null, productId: string | null) {
  if (!productId) return;
  if (!organizationId) throw new CommandError("invalid", "A shared connection can't belong to a product. Give it an owner first");
  const [p] = await db.select({ organizationId: schema.product.organizationId }).from(schema.product).where(eq(schema.product.id, productId));
  if (!p || p.organizationId !== organizationId) throw notFound("Product");
}

/** Add a connection. It's managed in Command from the start. Accounts that sign in with OAuth use "Connect" instead. */
export async function createConnection(db: Database, ctx: AuthContext, input: ConnectionInput) {
  assertPerson(ctx);
  const data = connectionSchema.parse(input);
  const def = connectorFor(data.provider);
  if (def.auth.kind === "oauth2") throw new CommandError("invalid", `${def.displayName} connects by signing in. Use Connect instead`);
  assertCanOwnConnection(ctx, data.organizationId);
  await checkProduct(db, data.organizationId, data.productId);
  const config = withHosting(normalizeConfig(def, data.config, {}), data);
  const parsed = def.configSchema.safeParse(config);
  if (!parsed.success) throw new CommandError("invalid", firstIssue(parsed.error, ""));
  const credentials = cleanCredentials(def, data.credentials);
  const secretCheck = def.secretSchema.safeParse(credentials);
  if (!secretCheck.success) throw new CommandError("invalid", firstIssue(secretCheck.error, "Credentials: "));
  const id = newId("connection");
  const secret = Object.keys(credentials).length ? encryptSecret(JSON.stringify(credentials), id) : null;
  await db.transaction(async (tx) => {
    await tx.insert(c).values({
      id,
      provider: def.provider,
      name: data.name,
      ownerOrganizationId: data.organizationId,
      productId: data.productId,
      config,
      credentialCiphertext: secret?.ciphertext ?? null,
      credentialKeyVersion: secret?.keyVersion ?? null,
      enabled: true,
      managedInUi: true,
      createdByUserId: ctx.principal.userId,
    });
    await recordAudit(tx, {
      actorUserId: ctx.principal.userId,
      via: ctx.principal.via,
      organizationId: data.organizationId,
      action: "connection.created",
      targetType: "connection",
      targetId: id,
      result: "success",
      // Names of the credential fields only, never values.
      details: { provider: def.provider, name: data.name, credentialFields: Object.keys(credentials) },
    });
  });
  return { id };
}

async function lockConnection(tx: Tx, ctx: AuthContext, id: string) {
  assertPerson(ctx);
  if (!ctx.canManageConnection(id)) throw notFound("Connection");
  const [row] = await tx.select().from(c).where(eq(c.id, id)).for("update");
  if (!row) throw notFound("Connection");
  return row;
}

/** What the edit form shows: settings, and which credential fields are set. Never the credentials. */
export async function getConnectionForEdit(db: Tx, ctx: AuthContext, id: string) {
  assertPerson(ctx);
  if (!ctx.canManageConnection(id)) throw notFound("Connection");
  const [row] = await db.select().from(c).where(eq(c.id, id));
  if (!row) throw notFound("Connection");
  const config = (row.config ?? {}) as Record<string, unknown>;
  const hosting = (config.hosting ?? {}) as Record<string, unknown>;
  let setFields: string[] = [];
  if (row.credentialCiphertext && row.credentialKeyVersion !== null) {
    try {
      setFields = Object.keys(JSON.parse(decryptSecret(row.credentialCiphertext, row.credentialKeyVersion, row.id)) as Record<string, unknown>);
    } catch {
      setFields = [];
    }
  }
  const def = getConnector(row.provider);
  const values: Record<string, string | boolean> = {};
  for (const f of def?.configFields ?? []) {
    const v = config[f.key];
    if (v === undefined || v === null) continue;
    values[f.key] = Array.isArray(v) ? v.join(", ") : typeof v === "boolean" ? v : typeof v === "string" ? redactUserinfo(v) : String(v);
  }
  return {
    id: row.id,
    provider: row.provider,
    name: row.name,
    organizationId: row.ownerOrganizationId,
    productId: row.productId,
    config: values,
    hostingProvider: typeof hosting.provider === "string" ? hosting.provider : "",
    hostingRegion: typeof hosting.region === "string" ? hosting.region : "",
    credentialFields: setFields,
    enabled: row.enabled,
    managedInUi: row.managedInUi,
    fromConfig: row.configKey !== null,
    oauth: def?.auth.kind === "oauth2",
  };
}

/** Change a connection's name, owner, product, settings or credentials. */
export async function updateConnection(db: Database, ctx: AuthContext, id: string, input: ConnectionInput) {
  const data = connectionSchema.parse(input);
  return db.transaction(async (tx) => {
    const current = await lockConnection(tx, ctx, id);
    if (data.provider !== current.provider) throw new CommandError("invalid", "A connection's provider can't change. Add a new connection instead");
    const def = connectorFor(current.provider);
    if (data.organizationId !== current.ownerOrganizationId) assertCanOwnConnection(ctx, data.organizationId);
    await checkProduct(tx, data.organizationId, data.productId);
    const config = withHosting(normalizeConfig(def, data.config, (current.config ?? {}) as Record<string, unknown>), data);
    const parsed = def.configSchema.safeParse(config);
    if (!parsed.success) throw new CommandError("invalid", firstIssue(parsed.error, ""));
    const given = def.auth.kind === "oauth2" ? {} : cleanCredentials(def, data.credentials);
    let secret: { ciphertext: string; keyVersion: number } | null = null;
    if (Object.keys(given).length) {
      let stored: Record<string, string> = {};
      if (current.credentialCiphertext && current.credentialKeyVersion !== null) {
        try {
          stored = JSON.parse(decryptSecret(current.credentialCiphertext, current.credentialKeyVersion, id)) as Record<string, string>;
        } catch {
          stored = {};
        }
      }
      const merged = { ...stored, ...given };
      const secretCheck = def.secretSchema.safeParse(merged);
      if (!secretCheck.success) throw new CommandError("invalid", firstIssue(secretCheck.error, "Credentials: "));
      secret = encryptSecret(JSON.stringify(merged), id);
    }
    await tx
      .update(c)
      .set({
        name: data.name,
        ownerOrganizationId: data.organizationId,
        productId: data.productId,
        config,
        ...(secret ? { credentialCiphertext: secret.ciphertext, credentialKeyVersion: secret.keyVersion, lastError: null } : {}),
        managedInUi: true,
      })
      .where(eq(c.id, id));
    await recordAudit(tx, {
      actorUserId: ctx.principal.userId,
      via: ctx.principal.via,
      organizationId: data.organizationId ?? current.ownerOrganizationId,
      action: "connection.updated",
      targetType: "connection",
      targetId: id,
      result: "success",
      details: { name: data.name, ownerChanged: data.organizationId !== current.ownerOrganizationId, credentialFields: Object.keys(given) },
    });
  });
}

/** Turn syncing on or off. Its resources stay. */
export async function setConnectionEnabled(db: Database, ctx: AuthContext, id: string, enabled: boolean) {
  await db.transaction(async (tx) => {
    const current = await lockConnection(tx, ctx, id);
    await tx.update(c).set({ enabled, managedInUi: true }).where(eq(c.id, id));
    await recordAudit(tx, {
      actorUserId: ctx.principal.userId,
      via: ctx.principal.via,
      organizationId: current.ownerOrganizationId,
      action: enabled ? "connection.enabled" : "connection.disabled",
      targetType: "connection",
      targetId: id,
      result: "success",
    });
  });
}

/**
 * Remove a connection. Resources already in an organization stay there,
 * unlinked. Refused while it still has Unassigned resources, which nobody
 * could see afterwards: assign them, or turn the connection off instead.
 * One that's still in command.yaml comes back on the next apply, so the
 * result says so.
 */
export async function deleteConnection(db: Database, ctx: AuthContext, id: string) {
  return db.transaction(async (tx) => {
    const current = await lockConnection(tx, ctx, id);
    const [row] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.resource)
      .where(and(eq(schema.resource.connectionId, id), isNull(schema.resource.organizationId)));
    if (row?.n) {
      throw new CommandError("conflict", `It still has ${row.n} unassigned resource${row.n === 1 ? "" : "s"}. Assign ${row.n === 1 ? "it" : "them"} first, or turn the connection off instead`);
    }
    await tx.delete(c).where(eq(c.id, id));
    await recordAudit(tx, {
      actorUserId: ctx.principal.userId,
      via: ctx.principal.via,
      organizationId: current.ownerOrganizationId,
      action: "connection.removed",
      targetType: "connection",
      targetId: id,
      result: "success",
      details: { name: current.name, provider: current.provider, fromConfig: current.configKey !== null },
    });
    return { fromConfig: current.configKey !== null };
  });
}
