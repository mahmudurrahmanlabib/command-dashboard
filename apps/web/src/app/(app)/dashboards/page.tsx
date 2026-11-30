import { redirect } from "next/navigation";

/** Each organization and product has one dashboard: its home. The organization is chosen in the top bar; its home holds this now. */
export default async function OldDashboards({ searchParams }: { searchParams: Promise<{ org?: string }> }) {
  const { org } = await searchParams;
  redirect(org ? `/o/${encodeURIComponent(org)}` : "/");
}
