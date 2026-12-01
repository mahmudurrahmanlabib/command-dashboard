"use server";
/**
 * Server actions for the web UI. Each one resolves the signed-in principal,
 * then calls @command/core, which does the authorization. Nothing here
 * duplicates permission logic.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  CommandError,
  approveChangeSet,
  createDashboard,
  createProduct,
  createResource,
  deleteResource,
  rejectChangeSet,
  runRules,
  saveDashboardLayout,
  setAiAccess,
  setLogo,
  setMyFeatures,
  updateProduct,
  updateResource,
  type AuthContext,
  type LogoTarget,
  type ResourceDetails,
  type UpdateResourceInput,
  type DashboardTemplate,
  type LayoutInput,
} from "@command/core";
import type { Database } from "@command/db";
import { downloadIcon, iconSearchEnabled, isIconSource, parseIconRef, searchIcons, type IconHit } from "@/lib/icon-search";
import { iconFor, matchMissingIcons, type IconMatchResult } from "@/lib/icon-match";
import { requireContext } from "@/lib/session";

export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false, error: string };

async function attempt<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    if (e instanceof CommandError) return { ok: false, error: e.message };
    const message = (e as { body?: { message?: string } })?.body?.message;
    if (message) return { ok: false, error: message };
    console.error(e);
    return { ok: false, error: "Something went wrong. Check the server logs." };
  }
}

export async function createProductAction(organizationId: string, name: string, description?: string, url?: string) {
  return attempt(async () => {
    const { ctx, db } = await requireContext();
    const id = await createProduct(db, ctx, { organizationId, name, description, url });
    // A product named after something in dashboard-icons ("Vaultwarden") gets its logo. Never fails the creation.
    const icon = await iconFor({ name });
    if (icon) await downloadIcon(icon).then((bytes) => setLogo(db, ctx, { kind: "product", id }, { bytes, source: icon })).catch(() => undefined);
    revalidatePath(`/o/${organizationId}`);
    return { id };
  });
}

export async function updateProductAction(id: string, input: { name: string; description?: string; url?: string }) {
  return attempt(async () => {
    const { ctx, db } = await requireContext();
    await updateProduct(db, ctx, id, input);
    revalidatePath("/", "layout");
  });
}

/** Settings → Features, and the first-sign-in choice (`onboarded`). */
export async function setMyFeaturesAction(features: Record<string, boolean>, onboarded = false) {
  return attempt(async () => {
    const { ctx, db } = await requireContext();
    await setMyFeatures(db, ctx, { features, onboarded });
    revalidatePath("/", "layout");
  });
}

export async function createResourceAction(input: {
  organizationId: string;
  productId?: string | null;
  type: string;
  displayName: string;
  url?: string;
  description?: string;
  hostingProvider?: string;
  hostingRegion?: string;
  expiresAt?: string;
  details?: ResourceDetails;
}) {
  return attempt(async () => {
    const { ctx, db } = await requireContext();
    const id = await createResource(db, ctx, input as Parameters<typeof createResource>[2]);
    await pickIconAutomatically(db, ctx, id, input);
    revalidatePath("/", "layout");
    return { id };
  });
}

/**
 * Give a new resource an icon without being asked: a server gets its operating
 * system's, anything else the dashboard-icons logo its name or address names
 * exactly ("Grafana", "vaultwarden.example.com"). No match, or icon search
 * switched off, and it simply shows its product's icon. Never fails the creation.
 */
async function pickIconAutomatically(db: Database, ctx: AuthContext, id: string, input: { type: string; displayName: string; url?: string; hostingProvider?: string; details?: ResourceDetails }) {
  try {
    const icon = await iconFor({ name: input.displayName, url: input.url, type: input.type, os: input.details?.os, hostingProvider: input.hostingProvider });
    if (icon) await setLogo(db, ctx, { kind: "resource", id }, { bytes: await downloadIcon(icon), source: icon });
  } catch {
    // The catalog is unreachable or the icon didn't validate. The product's icon is the fallback.
  }
}

export async function updateResourceAction(id: string, input: UpdateResourceInput) {
  return attempt(async () => {
    const { ctx, db } = await requireContext();
    const result = await updateResource(db, ctx, id, input);
    revalidatePath("/", "layout");
    return result;
  });
}

export async function deleteResourceAction(id: string) {
  return attempt(async () => {
    const { ctx, db } = await requireContext();
    const result = await deleteResource(db, ctx, id);
    revalidatePath("/", "layout");
    return result;
  });
}

export async function createDashboardAction(organizationId: string, title: string, template: DashboardTemplate) {
  const result = await attempt(async () => {
    const { ctx, db } = await requireContext();
    return { id: await createDashboard(db, ctx, { organizationId, title, template }) };
  });
  if (result.ok && result.data) redirect(`/d/${result.data.id}`);
  return result;
}

export async function saveLayoutAction(dashboardId: string, baseRevision: number, layout: LayoutInput, title?: string) {
  return attempt(async () => {
    const { ctx, db } = await requireContext();
    const saved = await saveDashboardLayout(db, ctx, { dashboardId, baseRevision, layout, title });
    revalidatePath(`/d/${dashboardId}`);
    return { revision: saved.revision };
  });
}

export async function approveChangeSetAction(id: string) {
  return attempt(async () => {
    const { ctx, db } = await requireContext();
    const result = await approveChangeSet(db, ctx, id);
    revalidatePath("/", "layout");
    return result;
  });
}

export async function rejectChangeSetAction(id: string, reason?: string) {
  return attempt(async () => {
    const { ctx, db } = await requireContext();
    await rejectChangeSet(db, ctx, id, reason);
    revalidatePath("/", "layout");
  });
}

export async function setAiAccessAction(organizationId: string, value: "off" | "read" | "read_write") {
  return attempt(async () => {
    const { ctx, db } = await requireContext();
    await setAiAccess(db, ctx, organizationId, value);
    revalidatePath("/settings/ai");
  });
}

export async function runRulesAction() {
  return attempt(async () => {
    const { ctx, db } = await requireContext();
    if (!ctx.connectionIdsForUnassigned().length) throw new CommandError("forbidden", "You don't manage any connections");
    const result = await runRules(db, {});
    revalidatePath("/inbox");
    return result;
  });
}

/* Logos ------------------------------------------------------------------- */

function parseTarget(target: LogoTarget): LogoTarget {
  if ((target.kind !== "organization" && target.kind !== "product" && target.kind !== "resource") || typeof target.id !== "string") throw new CommandError("invalid", "Unknown logo target");
  return { kind: target.kind, id: target.id };
}

export async function uploadLogoAction(target: LogoTarget, form: FormData) {
  return attempt(async () => {
    const { ctx, db } = await requireContext();
    const file = form.get("file");
    if (!(file instanceof File)) throw new CommandError("invalid", "Choose an image first.");
    if (file.size > 1_000_000) throw new CommandError("invalid", "Logos can be up to 1 MB.");
    const result = await setLogo(db, ctx, parseTarget(target), { bytes: Buffer.from(await file.arrayBuffer()), source: "upload" });
    revalidatePath("/", "layout");
    return result;
  });
}

/** Store an icon from a catalog as the logo. `ref` is "<source>:<name>" (a bare name means dashboard-icons). */
export async function applyIconLogoAction(target: LogoTarget, ref: string) {
  return attempt(async () => {
    if (!iconSearchEnabled()) throw new CommandError("forbidden", "Icon search is turned off on this instance.");
    const { ctx, db } = await requireContext();
    const parsed = parseIconRef(String(ref));
    if (!parsed) throw new CommandError("invalid", "Unknown icon.");
    let bytes: Buffer;
    try {
      bytes = await downloadIcon(`${parsed.source}:${parsed.name}`);
    } catch {
      throw new CommandError("invalid", "Couldn't download that icon. Try again, or upload a file.");
    }
    const result = await setLogo(db, ctx, parseTarget(target), { bytes, source: `${parsed.source}:${parsed.name}` });
    revalidatePath("/", "layout");
    return result;
  });
}

export async function removeLogoAction(target: LogoTarget) {
  return attempt(async () => {
    const { ctx, db } = await requireContext();
    const result = await setLogo(db, ctx, parseTarget(target), null);
    revalidatePath("/", "layout");
    return result;
  });
}

/** Find a dashboard-icons logo for every product and resource that has none, where this person organizes. */
export async function matchIconsAction(sources?: string[]): Promise<ActionResult<IconMatchResult>> {
  return attempt(async () => {
    const { ctx, db } = await requireContext();
    if (!iconSearchEnabled()) throw new CommandError("invalid", "Icon search is turned off (COMMAND_ICON_SEARCH=false).");
    const chosen = (Array.isArray(sources) ? sources : []).filter(isIconSource);
    if (Array.isArray(sources) && !chosen.length) throw new CommandError("invalid", "Choose at least one icon source.");
    const result = await matchMissingIcons(db, ctx, { sources: chosen });
    revalidatePath("/", "layout");
    return result;
  });
}

export async function searchIconsAction(query: string, sources?: string[]): Promise<ActionResult<IconHit[]>> {
  return attempt(async () => {
    await requireContext();
    if (!iconSearchEnabled()) return [];
    try {
      return await searchIcons(String(query).slice(0, 60), { sources: (Array.isArray(sources) ? sources : []).filter(isIconSource), limit: 24 });
    } catch (e) {
      console.warn("[command] icon search failed:", (e as Error).message);
      throw new CommandError("invalid", "Couldn't reach the icon catalogs.");
    }
  });
}
