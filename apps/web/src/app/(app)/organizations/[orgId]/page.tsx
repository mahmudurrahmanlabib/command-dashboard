import { redirect } from "next/navigation";

/** The organization page moved to /o/[orgId] (one page per organization); a product's overview is /p/[productId]. */
export default async function OldOrganizationPage({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<{ product?: string }> }) {
  const [{ orgId }, { product }] = await Promise.all([params, searchParams]);
  redirect(product ? `/p/${encodeURIComponent(product)}` : `/o/${encodeURIComponent(orgId)}`);
}
