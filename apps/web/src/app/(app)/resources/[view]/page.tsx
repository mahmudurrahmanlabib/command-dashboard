import { notFound } from "next/navigation";
import { CATEGORIES, type CategoryKey } from "@/components/catalog/resource-table";
import { ResourcesScreen, type RawSearch } from "@/components/catalog/resources-screen";

export async function generateMetadata({ params }: { params: Promise<{ view: string }> }) {
  const { view } = await params;
  return { title: CATEGORIES.find((c) => c.key === view)?.label ?? "Resources" };
}

/** One kind of resource: /resources/domains, /resources/hosting, /resources/apps, /resources/code. */
export default async function ResourcesViewPage({ params, searchParams }: { params: Promise<{ view: string }>; searchParams: Promise<RawSearch> }) {
  const [{ view }, raw] = await Promise.all([params, searchParams]);
  if (!CATEGORIES.some((c) => c.key === (view as CategoryKey))) notFound();
  return <ResourcesScreen raw={raw} view={view} />;
}
