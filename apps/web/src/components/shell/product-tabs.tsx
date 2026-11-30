import Link from "next/link";
import { cn } from "@/lib/utils";

/** A product's two views: its Overview (a dashboard of its own) and its Resources and health. */
export function ProductTabs({ productId, active }: { productId: string; active: "overview" | "resources" }) {
  const tabs = [
    { id: "overview", label: "Overview", href: `/p/${productId}` },
    { id: "resources", label: "Resources and health", href: `/p/${productId}/resources` },
  ] as const;
  return (
    <nav aria-label="Product" className="flex flex-wrap items-center gap-2">
      {tabs.map((t) => (
        <Link key={t.id} href={t.href} className={cn("pill", t.id === active && "solid")} aria-current={t.id === active ? "page" : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
