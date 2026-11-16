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
  rejectChangeSet,
  runRules,
  saveDashboardLayout,
  setAiAccess,
  setLogo,
  type LogoTarget,
  type DashboardTemplate,
  type LayoutInput,
} from "@command/core";
import { downloadIcon, iconSearchEnabled, searchIcons, type IconHit } from "@/lib/icon-search";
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

export async function createProductAction(organizationId: string, name: string, description?: string) {
  return attempt(async () => {
    const { ctx, db } = await requireContext();
    const id = await createProduct(db, ctx, { organizationId, name, description });
    revalidatePath(`/o/${organizationId}`);
    return { id };
  });
}

export async function createResourceAction(input: {
  organizationId: string;
  productId?: string | null;
  type: string;
  displayName: string;
  url?: string;
  description?: string;
}) {
  return attempt(async () => {
    const { ctx, db } = await requireContext();
    const id = await createResource(db, ctx, input as Parameters<typeof createResource>[2]);
    revalidatePath(`/o/${input.organizationId}`);
    return { id };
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
  if ((target.kind !== "organization" && target.kind !== "product") || typeof target.id !== "string") throw new CommandError("invalid", "Unknown logo target");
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

export async function applyIconLogoAction(target: LogoTarget, iconName: string) {
  return attempt(async () => {
    if (!iconSearchEnabled()) throw new CommandError("forbidden", "Icon search is turned off on this instance.");
    const { ctx, db } = await requireContext();
    let bytes: Buffer;
    try {
      bytes = await downloadIcon(iconName);
    } catch {
      throw new CommandError("invalid", "Couldn't download that icon. Try again, or upload a file.");
    }
    const result = await setLogo(db, ctx, parseTarget(target), { bytes, source: `dashboard-icons:${iconName}` });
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

export async function searchIconsAction(query: string): Promise<ActionResult<IconHit[]>> {
  return attempt(async () => {
    await requireContext();
    if (!iconSearchEnabled()) return [];
    try {
      return await searchIcons(String(query).slice(0, 60));
    } catch (e) {
      console.warn("[command] dashboard-icons search failed:", (e as Error).message);
      throw new CommandError("invalid", "Couldn't reach dashboard-icons.");
    }
  });
}
