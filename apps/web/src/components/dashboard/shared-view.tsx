"use client";
/**
 * A dashboard opened from a share link or an embed: read-only, no app chrome.
 * Same widgets as the app, with links into Command switched off (the viewer
 * isn't signed in) and the dashboard's own refresh interval.
 */
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import type { Layout, WidgetData } from "@command/core";
import { SectionHead } from "@/components/cmd/primitives";
import { WidgetView, type DashboardExtras } from "@/components/dashboard/widgets";

const byPosition = (a: { position: { y: number; x: number } }, b: { position: { y: number; x: number } }) => a.position.y - b.position.y || a.position.x - b.position.x;

export function SharedDashboardView({ layout, data, extras }: { layout: Layout; data: WidgetData; extras: DashboardExtras }) {
  const router = useRouter();
  const refreshSeconds = layout.settings?.refreshSeconds ?? 0;
  useEffect(() => {
    if (!refreshSeconds) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, refreshSeconds * 1000);
    return () => clearInterval(t);
  }, [refreshSeconds, router]);

  // Links into Command need a signed-in session; in a shared view they go nowhere.
  const stopInternalLinks = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    const href = a?.getAttribute("href");
    if (href && href.startsWith("/")) e.preventDefault();
  };

  if (!layout.sections.length) {
    return (
      <div className="card p-10 text-center">
        <p className="disp m-0 text-xl" style={{ fontWeight: 500 }}>This dashboard is empty</p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-[30px]" onClickCapture={stopInternalLinks}>
      {layout.sections.map((section) => {
        const widgets = layout.widgets.filter((w) => w.sectionId === section.id).sort(byPosition);
        if (!widgets.length) return null;
        return (
          <section key={section.id} className="flex flex-col gap-4" aria-labelledby={`h-${section.id}`}>
            <SectionHead id={`h-${section.id}`}>{section.title}</SectionHead>
            <div className="dgrid">
              {widgets.map((w) => (
                <div key={w.id} className="dcell" style={{ "--gc": `${w.position.x + 1} / span ${w.position.w}`, "--gr": `${w.position.y + 1} / span ${w.position.h}` } as React.CSSProperties}>
                  <WidgetView widget={w} data={data} extras={extras} />
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
