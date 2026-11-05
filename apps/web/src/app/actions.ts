"use server";
/**
 * Server actions for the web UI. Each one resolves the signed-in principal,
 * then calls @command/core, which does the authorization. Nothing here
 * duplicates permission logic.
 */
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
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
  slugify,
  type DashboardTemplate,
  type LayoutInput,
} from "@command/core";
import { auth } from "@/lib/auth";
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

export async function createOrganizationAction(name: string): Promise<ActionResult<{ id: string }>> {
  return attempt(async () => {
    const trimmed = name.trim();
    if (!trimmed) throw new CommandError("invalid", "Give the organization a name");
    const org = await auth.api.createOrganization({
      body: { name: trimmed, slug: `${slugify(trimmed)}-${Math.random().toString(36).slice(2, 6)}` },
      headers: await headers(),
    });
    if (!org) throw new CommandError("invalid", "Couldn't create the organization");
    revalidatePath("/", "layout");
    return { id: org.id };
  });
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

export async function inviteMemberAction(organizationId: string, email: string, role: "admin" | "editor" | "member" | "viewer") {
  return attempt(async () => {
    const { ctx } = await requireContext();
    ctx.assert("member:manage", organizationId);
    const invitation = await auth.api.createInvitation({
      body: { email: email.trim().toLowerCase(), role, organizationId },
      headers: await headers(),
    });
    revalidatePath(`/o/${organizationId}`);
    return { id: invitation.id };
  });
}
