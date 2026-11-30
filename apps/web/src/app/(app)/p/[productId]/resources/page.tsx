import { redirect } from "next/navigation";

/** A product's resources are listed on its page now. */
export default async function OldProductResources({ params }: { params: Promise<{ productId: string }> }) {
  const { productId } = await params;
  redirect(`/p/${encodeURIComponent(productId)}`);
}
