/**
 * Details a person writes about a resource: where a server lives, how to
 * reach it, what it costs. They are stored under `metadata.manual`, apart
 * from provider facts, so a sync never overwrites them and a provider can
 * never fake them.
 *
 * Command stores the *name* of an SSH key, never a key. Addresses, sign-in
 * details, costs and notes are not sent to AI clients (see aiSafeMetadata).
 */
import { z } from "zod";

/** The key inside `resource.metadata` that holds a person's own details. */
export const MANUAL_KEY = "manual";

const HOSTNAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+\.?$/;
const accountRef = z.string().trim().regex(/^res_[A-Za-z0-9]+$/, "Pick a cloud account");

/** The details that point at other resources (cloud accounts). Core checks each one is a visible account. */
export const ACCOUNT_REF_KEYS = ["registrarAccountId", "dnsAccountId", "hostingAccountId"] as const;

const KEY_MATERIAL = /BEGIN |PRIVATE KEY|^ssh-(rsa|ed25519|dss)\s|^ecdsa-sha2-|AAAA[0-9A-Za-z+/]{24}/;

export const resourceDetailsSchema = z
  .object({
    /** IP address or host name. Not a URL. */
    address: z.string().trim().max(253).regex(/^[A-Za-z0-9.:_-]+$/, "Use an IP address or a host name, without spaces or a scheme"),
    sshUser: z.string().trim().max(64).regex(/^[A-Za-z0-9._-]+$/, "Use the account name only"),
    sshPort: z.number().int().min(1).max(65535),
    sshKeyName: z
      .string()
      .trim()
      .max(80)
      .refine((v) => !KEY_MATERIAL.test(v), "Enter the key's name, not the key itself. Command never stores keys"),
    os: z.string().trim().max(40),
    /** What it costs per billing period. */
    cost: z.number().min(0).max(10_000_000),
    billingPeriod: z.enum(["monthly", "yearly"]),
    /** ISO 4217, e.g. USD. */
    currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Use a three-letter currency code, e.g. USD"),
    tags: z.array(z.string().trim().min(1).max(24)).max(12),
    notes: z.string().trim().max(1000),
    /** For a cloud account: the email or username it signs in with. Never a password. */
    login: z
      .string()
      .trim()
      .max(120)
      .refine((v) => !KEY_MATERIAL.test(v), "Enter the sign-in name, not a key. Command never stores keys"),
    /** For a cloud account: its plan ("Free", "Enterprise"). */
    plan: z.string().trim().max(40),
    /** The cloud account (a resource of type account) a domain is registered at. */
    registrarAccountId: accountRef,
    /** The cloud account a domain's DNS is hosted in. */
    dnsAccountId: accountRef,
    /** The cloud account a server is billed to. */
    hostingAccountId: accountRef,
    /** A domain's name servers, as host names. */
    nameservers: z.array(z.string().trim().toLowerCase().max(253).regex(HOSTNAME, "Use a host name such as ns1.example.com")).max(8),
    /** Whether the registration renews by itself. */
    autoRenew: z.boolean(),
  })
  .partial()
  .strict();

export type ResourceDetails = z.infer<typeof resourceDetailsSchema>;

/** Drop empty values so "no value" is always an absent key. */
export function cleanDetails(details: ResourceDetails | undefined): ResourceDetails {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(details ?? {})) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v) && !v.length) continue;
    out[k] = v;
  }
  // A currency or period without an amount means nothing.
  if (out.cost === undefined) {
    delete out.currency;
    delete out.billingPeriod;
  } else {
    out.currency ||= "USD";
    out.billingPeriod ||= "monthly";
  }
  return out as ResourceDetails;
}

/** What a resource costs per month, whatever its billing period. */
export function monthlyCostOf(details: ResourceDetails): number | undefined {
  if (details.cost === undefined) return undefined;
  return details.billingPeriod === "yearly" ? details.cost / 12 : details.cost;
}

/** A resource's hand-written details, tolerant of anything unexpected in storage. */
export function readResourceDetails(metadata: Record<string, unknown> | null | undefined): ResourceDetails {
  const raw = metadata?.[MANUAL_KEY];
  if (!raw || typeof raw !== "object") return {};
  // Before billing periods, the amount was stored as `monthlyCost`.
  const { monthlyCost, ...rest } = raw as Record<string, unknown>;
  const current = monthlyCost !== undefined && rest.cost === undefined ? { ...rest, cost: monthlyCost, billingPeriod: "monthly" } : rest;
  const parsed = resourceDetailsSchema.safeParse(current);
  return parsed.success ? parsed.data : {};
}

/** Provider facts only: metadata without the hand-written part. */
export function providerMetadata(metadata: Record<string, unknown> | null | undefined): Record<string, unknown> {
  const { [MANUAL_KEY]: _manual, ...rest } = metadata ?? {};
  return rest;
}

/** Metadata with `details` stored under the manual key (or the key removed when there are none). */
export function withDetails(metadata: Record<string, unknown> | null | undefined, details: ResourceDetails): Record<string, unknown> {
  const rest = providerMetadata(metadata);
  return Object.keys(details).length ? { ...rest, [MANUAL_KEY]: details } : rest;
}

/**
 * What an AI client may read: provider facts, plus the operating system and
 * tags, plan, name servers and auto-renew a person wrote. Addresses, sign-in
 * details (including an account's login), costs, notes and account links stay in Command.
 */
export function aiSafeMetadata(metadata: Record<string, unknown> | null | undefined): Record<string, unknown> {
  const { os, tags, plan, nameservers, autoRenew } = readResourceDetails(metadata);
  const safe: ResourceDetails = {
    ...(os ? { os } : {}),
    ...(tags?.length ? { tags } : {}),
    ...(plan ? { plan } : {}),
    ...(nameservers?.length ? { nameservers } : {}),
    ...(autoRenew !== undefined ? { autoRenew } : {}),
  };
  return withDetails(metadata, safe);
}
