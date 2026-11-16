/**
 * command.yaml: the instance's people, organizations, memberships and
 * provider accounts, declared in one file (ADR-0007).
 *
 * There is no sign-up, invitation or "create organization" flow. Whoever runs
 * the instance edits this file and restarts Command; `syncCommandConfig` makes
 * the database match it. The file is the source of truth for identity and
 * access. Everything else (products, resources, dashboards, rules) lives in the
 * database and is organized in the UI or by an AI through change sets.
 *
 * Secrets never need to sit in the file: any string can reference an
 * environment variable as ${NAME}.
 */
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { and, eq, inArray, isNotNull, notInArray } from "drizzle-orm";
import { newId, schema, type Database, type Tx } from "@command/db";
import { ORG_ROLES, type OrgRole } from "./authz";
import { recordAudit } from "./audit";
import { encryptSecret } from "./crypto";
import { ensureDefaultWorkspace } from "./orgs";

const USERNAME = /^[a-z0-9][a-z0-9._-]{1,39}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

const userSchema = z
  .object({
    username: z.string().regex(USERNAME, "2–40 characters: lowercase letters, digits, dots, dashes or underscores"),
    name: z.string().trim().min(1).max(120),
    email: z.email().optional(),
    /** Preferred. Create one with `pnpm command hash-password`. */
    password_hash: z.string().min(20).optional(),
    /** Plain password, normally "${SOME_ENV_VAR}". Hashed when the config is applied. */
    password: z.string().min(10, "Passwords need at least 10 characters").optional(),
    /** Instance admins manage connections and see the Unassigned inbox. */
    instance_admin: z.boolean().default(false),
    /** "required": the person must set up an authenticator app before using Command. */
    two_factor: z.enum(["optional", "required"]).default("optional"),
    /** Keep the account (and its history) but block sign-in. */
    disabled: z.boolean().default(false),
  })
  .strict()
  .refine((u) => Boolean(u.password_hash) !== Boolean(u.password), { message: "Set exactly one of password_hash or password" });

const organizationSchema = z
  .object({
    slug: z.string().regex(SLUG, "Lowercase letters, digits and dashes"),
    name: z.string().trim().min(1).max(120),
    /** What connected AI assistants may do in this organization. */
    ai_access: z.enum(["off", "read", "read_write"]).default("read_write"),
    /** username: role */
    members: z.record(z.string(), z.enum(ORG_ROLES)).default({}),
  })
  .strict();

const connectionSchema = z
  .object({
    /** Stable key. Renaming it creates a new connection. */
    id: z.string().regex(SLUG, "Lowercase letters, digits and dashes"),
    provider: z.enum(["cloudflare", "docker"]),
    name: z.string().trim().min(1).max(120),
    /** Owning organization's slug. Leave it out for a shared account whose resources can go to any organization. */
    organization: z.string().regex(SLUG).optional(),
    enabled: z.boolean().default(true),
    /** Settings that aren't secret: endpoint, account ids, and `hosting: { provider, region }`. */
    config: z.record(z.string(), z.unknown()).default({}),
    /** Secrets, encrypted at rest. Use ${ENV_VAR} references rather than literal values. */
    credentials: z.record(z.string(), z.string().min(1)).optional(),
  })
  .strict();

export const commandConfigSchema = z
  .object({
    version: z.literal(1),
    users: z.array(userSchema).min(1, "Declare at least one user"),
    organizations: z.array(organizationSchema).default([]),
    connections: z.array(connectionSchema).default([]),
  })
  .strict()
  .superRefine((c, ctx) => {
    const dup = (values: string[]) => values.filter((v, i) => values.indexOf(v) !== i);
    for (const u of dup(c.users.map((u) => u.username))) ctx.addIssue({ code: "custom", path: ["users"], message: `Username "${u}" is declared twice` });
    for (const e of dup(c.users.flatMap((u) => (u.email ? [u.email.toLowerCase()] : [])))) ctx.addIssue({ code: "custom", path: ["users"], message: `Email "${e}" is used twice` });
    for (const s of dup(c.organizations.map((o) => o.slug))) ctx.addIssue({ code: "custom", path: ["organizations"], message: `Organization "${s}" is declared twice` });
    for (const k of dup(c.connections.map((x) => x.id))) ctx.addIssue({ code: "custom", path: ["connections"], message: `Connection "${k}" is declared twice` });
    if (!c.users.some((u) => u.instance_admin && !u.disabled)) ctx.addIssue({ code: "custom", path: ["users"], message: "At least one enabled user needs instance_admin: true" });
    const usernames = new Set(c.users.map((u) => u.username));
    c.organizations.forEach((o, i) => {
      for (const name of Object.keys(o.members)) {
        if (!usernames.has(name)) ctx.addIssue({ code: "custom", path: ["organizations", i, "members", name], message: `No user "${name}" in users` });
      }
    });
    const slugs = new Set(c.organizations.map((o) => o.slug));
    c.connections.forEach((x, i) => {
      if (x.organization && !slugs.has(x.organization)) ctx.addIssue({ code: "custom", path: ["connections", i, "organization"], message: `No organization "${x.organization}"` });
    });
  });

export type CommandConfig = z.output<typeof commandConfigSchema>;

export class ConfigError extends Error {
  constructor(
    message: string,
    readonly issues: string[] = [],
  ) {
    super(issues.length ? `${message}\n  - ${issues.join("\n  - ")}` : message);
    this.name = "ConfigError";
  }
}

/** Replace ${NAME} in every string with the environment variable's value. Missing variables are errors. */
function interpolate(value: unknown, env: Record<string, string | undefined>, path: string, missing: string[]): unknown {
  if (typeof value === "string") {
    return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name: string) => {
      const v = env[name];
      if (v === undefined || v === "") {
        missing.push(`${path}: environment variable ${name} is not set`);
        return "";
      }
      return v;
    });
  }
  if (Array.isArray(value)) return value.map((v, i) => interpolate(v, env, `${path}[${i}]`, missing));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, interpolate(v, env, path ? `${path}.${k}` : k, missing)]));
  }
  return value;
}

/** Parse and validate command.yaml text. Throws ConfigError with one line per problem. */
export function parseCommandConfig(text: string, env: Record<string, string | undefined> = process.env): CommandConfig {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (e) {
    throw new ConfigError(`command.yaml isn't valid YAML: ${(e as Error).message}`);
  }
  const missing: string[] = [];
  const resolved = interpolate(raw, env, "", missing);
  if (missing.length) throw new ConfigError("command.yaml refers to missing environment variables", missing);
  const parsed = commandConfigSchema.safeParse(resolved);
  if (!parsed.success) {
    throw new ConfigError(
      "command.yaml has problems",
      parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
    );
  }
  return parsed.data;
}

export type PasswordHasher = {
  hash: (password: string) => Promise<string>;
  verify: (data: { hash: string; password: string }) => Promise<boolean>;
};

export type ConfigSyncResult = {
  users: { created: number; updated: number; disabled: number };
  organizations: { created: number; updated: number; detached: number };
  memberships: { added: number; changed: number; removed: number };
  connections: { created: number; updated: number; disabled: number };
  warnings: string[];
};

const REMOVED = "Removed from command.yaml";
const DISABLED = "Disabled in command.yaml";
const PLACEHOLDER_EMAIL_DOMAIN = "users.command.invalid";

/**
 * Make the database match command.yaml, in one transaction. Nothing is ever
 * hard-deleted: people who leave the file are blocked (their history stays),
 * organizations that leave it lose their members, and connections that leave
 * it are disabled.
 */
export async function syncCommandConfig(db: Database, config: CommandConfig, passwords: PasswordHasher): Promise<ConfigSyncResult> {
  const result: ConfigSyncResult = {
    users: { created: 0, updated: 0, disabled: 0 },
    organizations: { created: 0, updated: 0, detached: 0 },
    memberships: { added: 0, changed: 0, removed: 0 },
    connections: { created: 0, updated: 0, disabled: 0 },
    warnings: [],
  };
  // Hash outside the transaction: scrypt is slow on purpose.
  const plainPasswords = new Map<string, string>();
  for (const u of config.users) if (u.password) plainPasswords.set(u.username, u.password);
  if (plainPasswords.size) {
    result.warnings.push(
      `${[...plainPasswords.keys()].join(", ")}: plain password in command.yaml. Prefer password_hash (pnpm command hash-password).`,
    );
  }

  await db.transaction(async (tx) => {
    const now = new Date();
    const userIds = new Map<string, string>();

    /* Users ------------------------------------------------------------- */
    const existingUsers = await tx.select().from(schema.user);
    const credentials = await tx
      .select({ id: schema.account.id, userId: schema.account.userId, password: schema.account.password })
      .from(schema.account)
      .where(eq(schema.account.providerId, "credential"));
    const credentialByUser = new Map(credentials.map((c) => [c.userId, c]));

    for (const u of config.users) {
      const email = (u.email ?? `${u.username}@${PLACEHOLDER_EMAIL_DOMAIN}`).toLowerCase();
      // Match by username; adopt a pre-existing account by email the first time.
      const found =
        existingUsers.find((x) => x.username === u.username) ??
        (u.email ? existingUsers.find((x) => !x.username && x.email.toLowerCase() === email) : undefined);
      const role = u.instance_admin ? "admin" : "user";
      const banned = u.disabled;

      let userId: string;
      if (!found) {
        userId = newId("user");
        await tx.insert(schema.user).values({
          id: userId,
          name: u.name,
          email,
          emailVerified: true,
          username: u.username,
          displayUsername: u.username,
          role,
          banned,
          banReason: banned ? DISABLED : null,
          twoFactorRequired: u.two_factor === "required",
          createdAt: now,
          updatedAt: now,
        });
        result.users.created++;
      } else {
        userId = found.id;
        const configBan = found.banReason === REMOVED || found.banReason === DISABLED;
        const patch = {
          name: u.name,
          email,
          username: u.username,
          displayUsername: u.username,
          role,
          twoFactorRequired: u.two_factor === "required",
          // Only lift bans that the config itself put in place.
          banned: banned ? true : configBan ? false : found.banned,
          banReason: banned ? DISABLED : configBan ? null : found.banReason,
        };
        const changed = (Object.keys(patch) as (keyof typeof patch)[]).some((k) => (found as Record<string, unknown>)[k] !== patch[k]);
        if (changed) {
          await tx.update(schema.user).set({ ...patch, updatedAt: now }).where(eq(schema.user.id, userId));
          result.users.updated++;
        }
      }
      userIds.set(u.username, userId);

      // Password: the file wins. A changed password signs the person out everywhere.
      const current = credentialByUser.get(userId);
      let nextHash: string | null = null;
      if (u.password_hash) {
        if (current?.password !== u.password_hash) nextHash = u.password_hash;
      } else if (u.password) {
        const ok = current?.password ? await passwords.verify({ hash: current.password, password: u.password }) : false;
        if (!ok) nextHash = await passwords.hash(u.password);
      }
      if (nextHash) {
        if (current) {
          await tx.update(schema.account).set({ password: nextHash, updatedAt: now }).where(eq(schema.account.id, current.id));
          await tx.delete(schema.session).where(eq(schema.session.userId, userId));
        } else {
          await tx.insert(schema.account).values({
            id: newId("account"),
            accountId: userId,
            providerId: "credential",
            userId,
            password: nextHash,
            createdAt: now,
            updatedAt: now,
          });
        }
      }
      if (banned) await tx.delete(schema.session).where(eq(schema.session.userId, userId));
    }

    // Everyone not in the file is blocked and signed out.
    const keep = [...userIds.values()];
    const removed = await tx
      .update(schema.user)
      .set({ banned: true, banReason: REMOVED, updatedAt: now })
      .where(and(notInArray(schema.user.id, keep), eq(schema.user.banned, false)))
      .returning({ id: schema.user.id });
    const goneIds = (await tx.select({ id: schema.user.id }).from(schema.user).where(notInArray(schema.user.id, keep))).map((r) => r.id);
    if (goneIds.length) {
      await tx.delete(schema.session).where(inArray(schema.session.userId, goneIds));
      await tx.delete(schema.member).where(inArray(schema.member.userId, goneIds));
    }
    result.users.disabled = removed.length + config.users.filter((u) => u.disabled).length;

    /* Organizations and memberships -------------------------------------- */
    const existingOrgs = await tx.select().from(schema.organization);
    const orgIds = new Map<string, string>();
    for (const o of config.organizations) {
      const found = existingOrgs.find((x) => x.slug === o.slug);
      let orgId: string;
      if (!found) {
        orgId = newId("organization");
        await tx.insert(schema.organization).values({ id: orgId, name: o.name, slug: o.slug, createdAt: now });
        result.organizations.created++;
      } else {
        orgId = found.id;
        if (found.name !== o.name) {
          await tx.update(schema.organization).set({ name: o.name }).where(eq(schema.organization.id, orgId));
          result.organizations.updated++;
        }
      }
      orgIds.set(o.slug, orgId);
      await ensureDefaultWorkspace(tx, orgId);
      await tx
        .insert(schema.organizationSettings)
        .values({ organizationId: orgId, aiAccess: o.ai_access, updatedAt: now })
        .onConflictDoUpdate({ target: schema.organizationSettings.organizationId, set: { aiAccess: o.ai_access, updatedAt: now } });

      await syncMembers(tx, orgId, o.members, userIds, result, now);
    }
    const detached = existingOrgs.filter((x) => !orgIds.has(x.slug ?? ""));
    for (const org of detached) {
      const gone = await tx.delete(schema.member).where(eq(schema.member.organizationId, org.id)).returning({ id: schema.member.id });
      if (gone.length) {
        result.organizations.detached++;
        result.memberships.removed += gone.length;
        result.warnings.push(`Organization "${org.slug}" isn't in command.yaml anymore. Its data is kept, but nobody can open it.`);
      }
    }

    /* Connections ------------------------------------------------------- */
    const existingConnections = await tx.select().from(schema.connection);
    for (const c of config.connections) {
      // Adopt a connection made before command.yaml existed (same provider and name) instead of duplicating it.
      const found =
        existingConnections.find((x) => x.configKey === c.id) ??
        existingConnections.find((x) => x.configKey === null && x.provider === c.provider && x.name === c.name);
      if (found && found.provider !== c.provider) {
        throw new ConfigError(`Connection "${c.id}" changed provider from ${found.provider} to ${c.provider}. Give it a new id instead.`);
      }
      const id = found?.id ?? newId("connection");
      const values = {
        name: c.name,
        provider: c.provider,
        ownerOrganizationId: c.organization ? orgIds.get(c.organization)! : null,
        config: c.config,
        enabled: c.enabled,
        ...(c.credentials
          ? (() => {
              const { ciphertext, keyVersion } = encryptSecret(JSON.stringify(c.credentials), id);
              return { credentialCiphertext: ciphertext, credentialKeyVersion: keyVersion };
            })()
          : { credentialCiphertext: null, credentialKeyVersion: null }),
      };
      if (!found) {
        await tx.insert(schema.connection).values({ id, configKey: c.id, ...values });
        result.connections.created++;
      } else {
        await tx.update(schema.connection).set({ ...values, configKey: c.id }).where(eq(schema.connection.id, id));
        found.configKey = c.id;
        result.connections.updated++;
      }
    }
    const declared = config.connections.map((c) => c.id);
    const disabled = await tx
      .update(schema.connection)
      .set({ enabled: false })
      .where(
        and(
          isNotNull(schema.connection.configKey),
          eq(schema.connection.enabled, true),
          declared.length ? notInArray(schema.connection.configKey, declared) : undefined,
        ),
      )
      .returning({ id: schema.connection.id });
    result.connections.disabled = disabled.length;

    await recordAudit(tx, {
      via: "system",
      action: "config.applied",
      targetType: "instance",
      result: "success",
      details: { users: result.users, organizations: result.organizations, memberships: result.memberships, connections: result.connections },
    });
  });

  return result;
}

async function syncMembers(
  tx: Tx,
  organizationId: string,
  members: Record<string, OrgRole>,
  userIds: Map<string, string>,
  result: ConfigSyncResult,
  now: Date,
) {
  const desired = new Map(Object.entries(members).map(([username, role]) => [userIds.get(username)!, role]));
  const current = await tx.select().from(schema.member).where(eq(schema.member.organizationId, organizationId));
  for (const m of current) {
    const role = desired.get(m.userId);
    if (!role) {
      await tx.delete(schema.member).where(eq(schema.member.id, m.id));
      result.memberships.removed++;
    } else if (m.role !== role) {
      await tx.update(schema.member).set({ role }).where(eq(schema.member.id, m.id));
      result.memberships.changed++;
    }
    desired.delete(m.userId);
  }
  for (const [userId, role] of desired) {
    await tx.insert(schema.member).values({ id: newId("member"), organizationId, userId, role, createdAt: now });
    result.memberships.added++;
  }
}
