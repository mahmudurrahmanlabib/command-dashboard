import { redirect } from "next/navigation";

/** Products are listed on their organization's home. The organization is chosen in the top bar; its home holds this now. */
export default async function OldProducts({ searchParams }: { searchParams: Promise<{ org?: string }> }) {
  const { org } = await searchParams;
  redirect(org ? `/o/${encodeURIComponent(org)}` : "/");
}
