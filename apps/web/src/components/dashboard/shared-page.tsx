/**
 * The server side of a shared or embedded dashboard: resolve the token in core
 * (which authorizes, scopes and redacts), then render read-only. Every failure
 * is the same "not found", so a link reveals nothing about why it stopped.
 */
import { notFound } from "next/navigation";
import { CommandError, getSharedDashboard, METRICS } from "@command/core";
import { getDb } from "@command/db";
import { Chip } from "@/components/cmd/primitives";
import { SharedDashboardView } from "@/components/dashboard/shared-view";
import { parseRange } from "@/components/home/range-pills";
import { EntityLogo } from "@/components/logo";
import { TimeZoneCookie } from "@/components/shell/timezone-cookie";
import { getViewerTimeZone } from "@/lib/viewer-tz";

export async function loadShared(token: string, embed: boolean, range?: string) {
  const timeZone = await getViewerTimeZone();
  const shared = await getSharedDashboard(getDb(), token, { embed, timeZone, days: range ? parseRange(range) : undefined }).catch((e) => {
    if (e instanceof CommandError && e.code === "not_found") notFound();
    throw e;
  });
  return { ...shared, timeZone };
}

export function SharedPage({ shared, embed }: { shared: Awaited<ReturnType<typeof loadShared>>; embed: boolean }) {
  const extras = {
    orgId: shared.org.id,
    orgName: shared.org.name,
    canEditProductLogos: false,
    iconSearch: false,
    productResources: shared.productResources,
    proposed: [],
    healthContext: shared.healthContext,
    resolved: shared.resolved,
    metricLabels: Object.fromEntries(METRICS.map((m) => [m.key, m.label])),
  };
  return (
    <main className={embed ? "min-h-screen p-4" : "mx-auto min-h-screen max-w-[1600px] px-4 pb-16 pt-6 sm:px-8"}>
      <TimeZoneCookie current={shared.timeZone === "UTC" ? null : shared.timeZone} />
      {!embed && (
        <header className="flex flex-wrap items-center gap-x-4 gap-y-2 px-[14px] pb-6">
          <EntityLogo name={shared.org.name} size={44} />
          <div className="flex min-w-0 flex-col">
            <h1 className="disp m-0 truncate" style={{ fontSize: 26, fontWeight: 600, lineHeight: 1.1 }}>{shared.org.name}</h1>
            <span className="truncate text-[13px]" style={{ color: "var(--muted)" }}>{shared.dashboard.title}</span>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Chip size="xs">Read-only</Chip>
            {!shared.share.includeFinancial && <Chip size="xs">Financial data hidden</Chip>}
          </div>
        </header>
      )}
      <div className="px-[14px]">
        <SharedDashboardView layout={shared.layout} data={shared.data} extras={extras} />
      </div>
      {!embed && (
        <footer className="mt-10 px-[14px] text-[12px]" style={{ color: "var(--faint)" }}>
          Shared from Command · times in {shared.timeZone.replace(/_/g, " ")}
        </footer>
      )}
    </main>
  );
}
