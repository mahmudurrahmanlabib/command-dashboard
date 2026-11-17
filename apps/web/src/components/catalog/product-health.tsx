/**
 * The product page's four health mini cards: uptime, open issues, domain
 * renewal and hosting, scoped to one product (core health reads with
 * { productId }). Incident titles are provider text and render as text.
 */
import Link from "next/link";
import { ActivityIcon, GlobeIcon, ServerIcon, TriangleAlertIcon } from "lucide-react";
import type { DomainExpiry, Hosting, Issues, Uptime } from "@command/core";
import { ago } from "@/components/cmd/primitives";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import { plural } from "@/components/catalog/catalog-bits";

function Head({ tone, icon, title, chip }: { tone: string; icon: React.ReactNode; title: string; chip?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="tile" style={{ background: `var(--${tone}-soft)`, color: `var(--${tone}-tx)` }} aria-hidden="true">
        {icon}
      </span>
      <span className="disp" style={{ fontSize: 17, fontWeight: 500 }}>
        {title}
      </span>
      {chip && <span className="ml-auto">{chip}</span>}
    </div>
  );
}

function pct(n: number) {
  return `${n >= 99.995 ? 100 : Number(n.toFixed(2))}%`;
}

function Sparkline({ series }: { series: Uptime["series"] }) {
  if (!series.length) return null;
  const step = 200 / Math.max(1, series.length - 1);
  let last = 100;
  const pts = series.map((s, i) => {
    const v = s.pct ?? last;
    last = v;
    return `${(i * step).toFixed(1)},${(10 + Math.min(22, (100 - v) * 24)).toFixed(1)}`;
  });
  const line = `M${pts.join(" L")}`;
  return (
    <svg viewBox="0 0 200 36" preserveAspectRatio="none" aria-hidden="true" style={{ width: "100%", height: 36 }}>
      <path d={`${line} V36 H0 Z`} style={{ fill: "var(--green-soft)" }} />
      <path d={line} style={{ fill: "none", stroke: "var(--green)", strokeWidth: 2.2, strokeLinejoin: "round", vectorEffect: "non-scaling-stroke" }} />
    </svg>
  );
}

export function ProductHealth({ uptime, issues, expiry, hosting }: { uptime: Uptime; issues: Issues; expiry: DomainExpiry; hosting: Hosting }) {
  const dips = uptime.series.filter((s) => s.pct !== null && s.pct < 100);
  const latestDip = dips.at(-1);
  const worst = issues.bySeverity.critical ? "critical" : issues.bySeverity.warning ? "warning" : issues.bySeverity.info ? "info" : null;
  const top = issues.open[0];
  const domain = expiry.items[0];
  const host = hosting.providers[0];
  const regions = host ? host.regions.map((r) => r.region) : [];

  return (
    <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))" }}>
      <article className="mini">
        <Head
          tone="green"
          icon={<ActivityIcon className="i" />}
          title="Uptime"
          chip={
            uptime.overallPct === null ? (
              <span className="chip">No checks</span>
            ) : uptime.downNow ? (
              <span className="chip bad">{uptime.downNow} down</span>
            ) : (
              <span className="chip ok">All up</span>
            )
          }
        />
        <span className="n">{uptime.overallPct === null ? "—" : pct(uptime.overallPct)}</span>
        {uptime.overallPct !== null && <Sparkline series={uptime.series} />}
        <span className="s">
          {uptime.resources.length ? `${uptime.resources.length} monitored` : "Nothing monitored yet"}
          {uptime.resources.length > 0 &&
            (latestDip ? ` · ${plural(dips.length, "day")} with downtime, latest ${ago(latestDip.day)}` : " · no downtime")}
        </span>
      </article>

      <article className="mini">
        <Head
          tone="red"
          icon={<TriangleAlertIcon className="i" />}
          title="Open issues"
          chip={
            worst === "critical" ? (
              <span className="chip bad">Critical</span>
            ) : worst === "warning" ? (
              <span className="chip warn">Warning</span>
            ) : worst === "info" ? (
              <span className="chip">Info</span>
            ) : (
              <span className="chip ok">None</span>
            )
          }
        />
        <span className="n">{issues.openCount}</span>
        {top ? (
          <Link href={`/r/${top.resourceId}`} className="truncate font-medium hover:underline">
            {top.title}
          </Link>
        ) : (
          <span className="truncate font-medium" style={{ color: "var(--muted)" }}>
            Nothing open
          </span>
        )}
        <span className="s">
          {[
            top ? ago(top.startedAt) : null,
            issues.resolvedInWindow
              ? `${issues.resolvedInWindow} resolved this week${issues.mttrMinutes !== null ? ` (${issues.mttrMinutes} min)` : ""}`
              : "none resolved this week",
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </article>

      <article className="mini">
        <Head tone="orange" icon={<GlobeIcon className="i" />} title="Domain" />
        {domain ? (
          <>
            <span className="n">
              {domain.daysLeft < 0 ? "Expired" : domain.daysLeft}{" "}
              {domain.daysLeft >= 0 && <span style={{ fontSize: 16, color: "var(--muted)" }}>{domain.daysLeft === 1 ? "day" : "days"}</span>}
            </span>
            <div
              className="bar"
              role="img"
              aria-label={`${domain.daysLeft} days until renewal`}
              style={{ background: domain.daysLeft <= expiry.warnDays ? "var(--amber-soft)" : "var(--green-soft)" }}
            >
              <i
                style={{
                  width: `${Math.max(4, Math.min(100, (domain.daysLeft / 180) * 100))}%`,
                  background: domain.daysLeft < 0 ? "var(--red)" : domain.daysLeft <= expiry.warnDays ? "var(--amber)" : "var(--green)",
                }}
              />
            </div>
            <span className="s">
              {domain.name} · renews {new Date(domain.expiresAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
              {expiry.total > 1 ? ` · ${expiry.total - 1} more` : ""}
            </span>
          </>
        ) : (
          <>
            <span className="n">—</span>
            <span className="s">No domains in this product</span>
          </>
        )}
      </article>

      <article className="mini">
        <Head tone="violet" icon={<ServerIcon className="i" />} title="Hosting" />
        {host && host.provider !== "Not reported" ? (
          <>
            <div className="flex items-center gap-3">
              <ProviderLogo name={host.provider} size={40} />
              <span className="flex min-w-0 flex-col">
                <span className="disp truncate" style={{ fontSize: 22, fontWeight: 500, lineHeight: 1.1 }}>
                  {host.provider}
                </span>
                <span className="truncate" style={{ color: "var(--muted)" }}>
                  {regions.slice(0, 2).join(" · ")}
                </span>
              </span>
            </div>
            <span className="s">
              {plural(hosting.total, "instance")}
              {hosting.providers.length > 1
                ? ` · ${hosting.providers.length} providers`
                : regions.length === 1
                  ? hosting.total > 1
                    ? `, all in ${regions[0]}`
                    : ` in ${regions[0]}`
                  : ` across ${regions.length} regions`}
            </span>
          </>
        ) : (
          <>
            <span className="n">—</span>
            <span className="s">{hosting.total ? `${plural(hosting.total, "instance")}, host not reported` : "No apps, servers or containers here"}</span>
          </>
        )}
      </article>
    </div>
  );
}
