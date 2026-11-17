"use server";
/**
 * Server actions for the Organize screens. They resolve the signed-in
 * principal and call @command/core, which does the authorization.
 */
import { revalidatePath } from "next/cache";
import { CommandError, assignResources } from "@command/core";
import { requireContext } from "@/lib/session";

export type OrganizeResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

export async function assignResourcesAction(input: { resourceIds: string[]; organizationId: string; productId?: string | null }): Promise<OrganizeResult<{ assigned: number }>> {
  try {
    const { ctx, db } = await requireContext();
    const data = await assignResources(db, ctx, {
      resourceIds: Array.isArray(input?.resourceIds) ? input.resourceIds.map(String) : [],
      organizationId: String(input?.organizationId ?? ""),
      productId: input?.productId ? String(input.productId) : null,
    });
    revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (e) {
    if (e instanceof CommandError) return { ok: false, error: e.message };
    if ((e as { name?: string })?.name === "ZodError") return { ok: false, error: "Pick an organization and at least one resource." };
    console.error(e);
    return { ok: false, error: "Something went wrong. Check the server logs." };
  }
}
