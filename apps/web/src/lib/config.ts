/**
 * Finds command.yaml, validates it and makes the database match (ADR-0007).
 * Runs once at server start (instrumentation.ts) and from the CLI and seed
 * scripts. Edit the file, then restart Command to apply changes.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { ConfigError, parseCommandConfig, syncCommandConfig, type CommandConfig, type ConfigSyncResult } from "@command/core";
import type { Database } from "@command/db";
import { setConfigStatus } from "./config-status";

function candidates(): string[] {
  if (process.env.COMMAND_CONFIG) return [path.resolve(/*turbopackIgnore: true*/ process.env.COMMAND_CONFIG)];
  // `pnpm dev` runs inside apps/web; Docker and `pnpm start` run from the repository or /app.
  return [path.resolve(process.cwd(), "command.yaml"), path.resolve(process.cwd(), "../../command.yaml")];
}

export function findConfig(): string | null {
  return candidates().find((f) => existsSync(/*turbopackIgnore: true*/ f)) ?? null;
}

export function loadConfig(file = findConfig()): { file: string; config: CommandConfig } {
  if (!file) throw new ConfigError(`No command.yaml found. Looked in: ${candidates().join(", ")}. Copy command.example.yaml to start.`);
  return { file, config: parseCommandConfig(readFileSync(/*turbopackIgnore: true*/ file, "utf8")) };
}

export async function applyConfig(db: Database, file = findConfig()): Promise<{ file: string; result: ConfigSyncResult }> {
  const { file: f, config } = loadConfig(file);
  const result = await syncCommandConfig(db, config, { hash: hashPassword, verify: verifyPassword });
  return { file: f, result };
}

/** Called on server start. Never throws: a broken file keeps the last applied state and is reported on the login page. */
export async function applyConfigOnStartup(db: Database) {
  const file = findConfig();
  if (!file) {
    setConfigStatus({ state: "missing", searched: candidates() });
    console.error(`[command] No command.yaml found (looked in ${candidates().join(", ")}). Nobody can sign in until you add one.`);
    return;
  }
  try {
    const { result } = await applyConfig(db, file);
    setConfigStatus({ state: "applied", file, at: new Date().toISOString(), result });
    const { users, organizations, memberships, connections } = result;
    console.log(
      `[command] Applied ${file}: users +${users.created} ~${users.updated} blocked ${users.disabled}; ` +
        `orgs +${organizations.created} ~${organizations.updated}; members +${memberships.added} ~${memberships.changed} -${memberships.removed}; ` +
        `connections +${connections.created} ~${connections.updated} off ${connections.disabled}`,
    );
    for (const w of result.warnings) console.warn(`[command] ${w}`);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    setConfigStatus({ state: "invalid", file, message });
    console.error(`[command] ${file} was not applied. The previous settings stay in effect.\n${message}`);
  }
}
