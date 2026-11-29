/**
 * Opening a connection for a connector: parse its settings with the
 * connector's schema, decrypt its credentials, and hand it an HTTP client
 * bound to its network policy. Shared by sync (connector-runtime.ts) and
 * calendar actions (calendar.ts).
 *
 * Errors here are configuration problems. Their messages name the setting,
 * never its value (threat model T8).
 */
import { eq } from "drizzle-orm";
import { schema, type Database } from "@command/db";
import { ConnectorError, type ConnectorContext, type ConnectorDefinition } from "./connectors";
import { decryptSecret, encryptSecret } from "./crypto";
import { createHttpClient, privateNetworksAllowed, type HttpClient } from "./safe-fetch";

export type ConnectionRow = typeof schema.connection.$inferSelect;

/** A configuration problem: missing or invalid settings or credentials. */
export class ConfigurationError extends ConnectorError {
  constructor(message: string) {
    super(`Configuration: ${message}`);
    this.name = "ConfigurationError";
  }
}

export function readCredentials(row: Pick<ConnectionRow, "id" | "credentialCiphertext" | "credentialKeyVersion">): Record<string, unknown> {
  if (!row.credentialCiphertext || row.credentialKeyVersion === null) return {};
  try {
    return JSON.parse(decryptSecret(row.credentialCiphertext, row.credentialKeyVersion, row.id)) as Record<string, unknown>;
  } catch {
    throw new ConfigurationError("the stored credentials can't be decrypted. Check COMMAND_ENCRYPTION_KEY, or enter the credentials again");
  }
}

/** Every credential value long enough to matter, so error messages can be scrubbed of them. */
export function secretValues(secret: unknown): string[] {
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string" && v.length >= 6) out.push(v);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(secret);
  return out;
}

function issuesOf(error: unknown): string {
  const issues = (error as { issues?: { path: PropertyKey[]; message: string }[] }).issues;
  if (!issues?.length) return "invalid";
  return issues
    .slice(0, 3)
    .map((i) => `${i.path.map(String).join(".") || "value"}: ${i.message}`)
    .join("; ");
}

export function httpClientFor(def: ConnectorDefinition, config: unknown, secret: unknown): HttpClient {
  const extra = def.network?.(config, secret) ?? {};
  return createHttpClient({ ...extra, allowPrivate: !!def.privateNetwork && privateNetworksAllowed() });
}

/**
 * Build the context a connector runs with. `saveSecret` re-encrypts and stores refreshed
 * credentials (an OAuth access token) right away, outside any sync transaction.
 */
export function openConnectorContext(
  db: Database,
  row: ConnectionRow,
  def: ConnectorDefinition,
  opts: { signal: AbortSignal; now?: Date },
): ConnectorContext {
  const parsedConfig = def.configSchema.safeParse(row.config ?? {});
  if (!parsedConfig.success) throw new ConfigurationError(issuesOf(parsedConfig.error));
  const raw = readCredentials(row);
  const parsedSecret = def.secretSchema.safeParse(raw);
  if (!parsedSecret.success) {
    throw new ConfigurationError(
      Object.keys(raw).length ? `credentials ${issuesOf(parsedSecret.error)}` : `credentials are missing. Add them on the Connections page${def.auth.kind === "oauth2" ? " (Reconnect)" : ""}`,
    );
  }
  let current = parsedSecret.data;
  return {
    connectionId: row.id,
    connectionName: row.name,
    config: parsedConfig.data,
    get secret() {
      return current;
    },
    http: httpClientFor(def, parsedConfig.data, parsedSecret.data),
    signal: opts.signal,
    now: opts.now ?? new Date(),
    lastSyncAt: row.lastSyncAt,
    saveSecret: async (next) => {
      current = next;
      const { ciphertext, keyVersion } = encryptSecret(JSON.stringify(next), row.id);
      await db.update(schema.connection).set({ credentialCiphertext: ciphertext, credentialKeyVersion: keyVersion }).where(eq(schema.connection.id, row.id));
    },
  } as ConnectorContext;
}
