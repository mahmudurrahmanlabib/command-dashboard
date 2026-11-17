"use server";
/**
 * Server actions for the catalog screens (product, resource, Products and
 * Resources lists). Each resolves the signed-in principal and calls core,
 * which does the authorization.
 */
import { revalidatePath } from "next/cache";
import { CommandError, assignResources } from "@command/core";
import { requireContext } from "@/lib/session";

export type CatalogResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

/** Move one resource to an organization and, optionally, a product. Uses the same core path as the Unassigned inbox. */
export async function moveResourceAction(input: { resourceId: string; organizationId: string; productId: string | null }): Promise<CatalogResult<{ changed: boolean }>> {
  try {
    const { ctx, db } = await requireContext();
    const { assigned } = await assignResources(db, ctx, { resourceIds: [input.resourceId], organizationId: input.organizationId, productId: input.productId });
    revalidatePath("/resources");
    revalidatePath("/products");
    revalidatePath(`/r/${input.resourceId}`);
    return { ok: true, data: { changed: assigned > 0 } };
  } catch (e) {
    if (e instanceof CommandError) return { ok: false, error: e.message };
    console.error(e);
    return { ok: false, error: "Something went wrong. Check the server logs." };
  }
}
