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
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { newId, schema, type Database, type Tx } from "@command/db";
import type { AuthContext } from "./authz";
import { recordAudit } from "./audit";
import { decryptSecret, encryptSecret } from "./crypto";
import { CommandError, forbidden, notFound } from "./errors";

const c = schema.connection;

/** The credential fields each provider takes. Nothing else is stored. */
export const CONNECTION_CREDENTIALS = {
  cloudflare: ["apiToken"],
  docker: ["tlsCa", "tlsCert", "tlsKey"],
} as const;

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || undefined);

export const connectionSchema = z.object({
  provider: z.enum(["cloudflare", "docker"]),
  name: z.string().trim().min(1, "Enter a name").max(120),
  /** null = shared: its resources can go to any organization. Instance admins only. */
  organizationId: z.string().nullish().transform((v) => v || null),
  /** Cloudflare account ids. */
  accountIds: z.array(z.string().trim().min(1).max(64)).max(20).default([]),
  /** Docker endpoint, e.g. tcp://10.0.0.5:2376 or unix:///var/run/docker.sock. */
  endpoint: text(300).refine((v) => !v || /^(tcp|unix|ssh|https?):\/\//i.test(v), "Use tcp://, unix://, ssh:// or https://"),
  hostingProvider: text(80),
  hostingRegion: text(80),
  /** Only the fields in CONNECTION_CREDENTIALS for the provider. Empty = keep what's stored. */
  credentials: z.record(z.string(), z.string().max(20_000)).default({}),
});
export type ConnectionInput = z.input<typeof connectionSchema>;

function assertPerson(ctx: AuthContext) {
  if (ctx.principal.via === "mcp") throw forbidden("AI clients can't change connections");
}

/** May the viewer own a connection in this organization (or a shared one)? */
function assertCanOwn(ctx: AuthContext, organizationId: string | null) {
  if (organizationId) ctx.assert("connection:manage", organizationId);
  else if (!ctx.principal.isInstanceAdmin) throw forbidden("Only instance admins can manage shared connections");
}

function buildConfig(data: z.output<typeof connectionSchema>, previous: Record<string, unknown> = {}): Record<string, unknown> {
  const hosting = data.hostingProvider || data.hostingRegion ? { provider: data.hostingProvider, region: data.hostingRegion } : undefined;
  // Keep settings this form doesn't show (e.g. accountName from command.yaml).
  const { accountIds: _a, endpoint: _e, hosting: _h, ...rest } = previous;
  return data.provider === "cloudflare"
    ? { ...rest, ...(data.accountIds.length ? { accountIds: data.accountIds } : {}) }
    : { ...rest, ...(data.endpoint ? { endpoint: data.endpoint } : {}), ...(hosting ? { hosting } : {}) };
}

function cleanCredentials(provider: keyof typeof CONNECTION_CREDENTIALS, given: Record<string, string>) {
  const allowed: readonly string[] = CONNECTION_CREDENTIALS[provider];
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(given)) {
    if (!allowed.includes(k)) throw new CommandError("invalid", `Unknown credential "${k}" for ${provider}`);
    if (v.trim()) out[k] = v.trim();
  }
  return out;
}

/** Add a connection. It's managed in Command from the start. */
export async function createConnection(db: Database, ctx: AuthContext, input: ConnectionInput) {
  assertPerson(ctx);
  const data = connectionSchema.parse(input);
  assertCanOwn(ctx, data.organizationId);
  const credentials = cleanCredentials(data.provider, data.credentials);
  const id = newId("connection");
  const secret = Object.keys(credentials).length ? encryptSecret(JSON.stringify(credentials), id) : null;
  await db.transaction(async (tx) => {
    await tx.insert(c).values({
      id,
      provider: data.provider,
      name: data.name,
      ownerOrganizationId: data.organizationId,
      config: buildConfig(data),
      credentialCiphertext: secret?.ciphertext ?? null,
      credentialKeyVersion: secret?.keyVersion ?? null,
      enabled: true,
      managedInUi: true,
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
      details: { provider: data.provider, name: data.name, credentialFields: Object.keys(credentials) },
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
  return {
    id: row.id,
    provider: row.provider,
    name: row.name,
    organizationId: row.ownerOrganizationId,
    accountIds: Array.isArray(config.accountIds) ? config.accountIds.filter((x): x is string => typeof x === "string") : [],
    endpoint: typeof config.endpoint === "string" ? config.endpoint.replace(/^([a-z][a-z0-9+.-]*:\/\/[^:@/]+):[^@/]*@/i, "$1:‹redacted›@") : "",
    hostingProvider: typeof hosting.provider === "string" ? hosting.provider : "",
    hostingRegion: typeof hosting.region === "string" ? hosting.region : "",
    credentialFields: setFields,
    enabled: row.enabled,
    managedInUi: row.managedInUi,
    fromConfig: row.configKey !== null,
  };
}

/** Change a connection's name, owner, settings or credentials. */
export async function updateConnection(db: Database, ctx: AuthContext, id: string, input: ConnectionInput) {
  const data = connectionSchema.parse(input);
  return db.transaction(async (tx) => {
    const current = await lockConnection(tx, ctx, id);
    if (data.provider !== current.provider) throw new CommandError("invalid", "A connection's provider can't change. Add a new connection instead");
    if (data.organizationId !== current.ownerOrganizationId) assertCanOwn(ctx, data.organizationId);
    const given = cleanCredentials(data.provider, data.credentials);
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
      secret = encryptSecret(JSON.stringify({ ...stored, ...given }), id);
    }
    // A redacted endpoint coming back unchanged means "keep the stored one".
    const keepEndpoint = data.endpoint?.includes("‹redacted›");
    const config = buildConfig({ ...data, endpoint: keepEndpoint ? undefined : data.endpoint }, current.config as Record<string, unknown>);
    if (keepEndpoint && typeof (current.config as Record<string, unknown>).endpoint === "string") config.endpoint = (current.config as Record<string, unknown>).endpoint;
    await tx
      .update(c)
      .set({
        name: data.name,
        ownerOrganizationId: data.organizationId,
        config,
        ...(secret ? { credentialCiphertext: secret.ciphertext, credentialKeyVersion: secret.keyVersion } : {}),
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
