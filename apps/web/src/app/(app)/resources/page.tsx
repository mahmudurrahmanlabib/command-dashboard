import { redirect } from "next/navigation";
import { CATEGORY_KEYS, type CategoryKey } from "@/components/catalog/resource-table";
import { ResourcesScreen, type RawSearch } from "@/components/catalog/resources-screen";

export const metadata = { title: "Resources" };

/** All resources, one table per kind. `?view=domains` links from before views had their own paths still work. */
export default async function ResourcesPage({ searchParams }: { searchParams: Promise<RawSearch> }) {
  const raw = await searchParams;
  const view = Array.isArray(raw.view) ? raw.view[0] : raw.view;
  if (view && CATEGORY_KEYS.includes(view as CategoryKey)) {
    const { view: _v, ...rest } = raw;
    const sp = new URLSearchParams(Object.entries(rest).flatMap(([k, v]) => (v === undefined ? [] : (Array.isArray(v) ? v : [v]).map((x) => [k, x] as [string, string]))));
    redirect(`/resources/${view}${sp.size ? `?${sp}` : ""}`);
  }
  return <ResourcesScreen raw={raw} />;
}
