/**
 * The per-operation sections of the review screen: new rules, new products,
 * assignments, registrations, dashboards and what stays in Unassigned.
 * Names, reasons and titles written by the AI or a provider render as text.
 */
import Link from "next/link";
import { ArrowRightIcon, CircleAlertIcon, FilterIcon, PlusIcon, ShieldAlertIcon } from "lucide-react";
import type { ChangeSetReview, ReviewDashboard, ReviewRule } from "@command/core";
import { SectionHead } from "@/components/cmd/primitives";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import { monogram, monogramColor } from "@/components/logo";
import { ResourceIcon, To, plural } from "@/components/organize/bits";

function Head({ id, title, count, op, aside }: { id: string; title: string; count: number; op: string; aside?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <SectionHead id={id} count={count}>{title}</SectionHead>
      <span className="op">{op}</span>
      {aside && <span className="ml-auto" style={{ fontSize: 13, color: "var(--muted)" }}>{aside}</span>}
    </div>
  );
}

/** Errors (red) and warnings (amber) from validation, as text. */
export function OpNotes({ errors, warnings }: { errors: string[]; warnings: string[] }) {
  if (!errors.length && !warnings.length) return null;
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0" style={{ fontSize: 12.5 }}>
      {errors.map((e) => (
        <li key={`e-${e}`} className="flex items-start gap-1.5" style={{ color: "var(--red-tx)" }}>
          <CircleAlertIcon style={{ width: 14, height: 14, marginTop: 2, flex: "none" }} aria-hidden="true" />
          {e}
        </li>
      ))}
      {warnings.map((w) => (
        <li key={`w-${w}`} className="flex items-start gap-1.5" style={{ color: "var(--amber-tx)" }}>
          <CircleAlertIcon style={{ width: 14, height: 14, marginTop: 2, flex: "none" }} aria-hidden="true" />
          {w}
        </li>
      ))}
    </ul>
  );
}

const PLURAL: Record<string, string> = { domain: "domains", container: "containers", application: "applications", server: "servers", repository: "repositories", monitor: "monitors", url: "links", service: "services", custom: "resources" };

function matchesLine(r: ReviewRule) {
  const m = r.matches;
  if (m.when === "placed") return m.count ? `Placed ${m.count} when applied` : "Placed nothing yet. It applies on every sync";
  if (m.when === "now") return m.count ? `Matches ${m.count} now` : "Matches nothing right now. It applies to future syncs";
  return m.count ? `Matched ${m.count} when proposed` : "Matched nothing when proposed. It applies to future syncs";
}

export function RulesSection({ rules }: { rules: ReviewRule[] }) {
  if (!rules.length) return null;
  return (
    <section aria-labelledby="rules-h" className="flex flex-col gap-3.5">
      <Head id="rules-h" title="New rules" count={rules.length} op="create_rule" aside="Rules match facts from connectors, never names." />
      {rules.map((r) => (
        <article key={r.index} className="card flex flex-col gap-3 px-5 py-[18px]" style={!r.ok ? { borderColor: "var(--red-line)" } : undefined}>
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="chip rule" style={{ width: 34, height: 34, padding: 0, justifyContent: "center" }} aria-hidden="true">
              <FilterIcon style={{ width: 16, height: 16 }} />
            </span>
            <span className="sr-only">Rule {r.name}:</span>
            {r.conditions.length === 0 ? (
              <span style={{ color: "var(--muted)" }}>Everything from {r.connection.name}</span>
            ) : (
              r.conditions.map((c, i) => (
                <span key={`${c.fact}-${i}`} className="contents">
                  <span style={{ color: "var(--muted)" }}>{i === 0 ? "When" : "and"}</span>
                  <span className="fact">{c.fact}</span>
                  <span style={{ color: "var(--muted)" }}>{c.op === "equals" ? "is" : "is one of"}</span>
                  {(Array.isArray(c.value) ? c.value : [c.value]).map((v) => (
                    <span key={v} className="fact">{v}</span>
                  ))}
                </span>
              ))
            )}
            {r.resourceType && <span className="chip xs">{PLURAL[r.resourceType] ?? r.resourceType} only</span>}
            <ArrowRightIcon className="i" style={{ color: "var(--faint)" }} aria-label="goes to" />
            <To className="disp" style={{ fontSize: 17 }} org={r.target.organization.name} product={r.target.product?.name} />
            {r.target.newProduct && <span className="chip xs">new</span>}
            <span className="ml-auto inline-flex items-center gap-2" style={{ fontSize: 12.5, color: "var(--faint)" }}>
              <span className="hidden sm:inline">{r.connection.name}</span>
              <ProviderLogo name={r.connection.provider ?? r.connection.name} size={26} label={r.connection.provider ?? undefined} />
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5" style={{ fontSize: 13, color: "var(--muted)" }}>
            {matchesLine(r)}
            {r.matches.sample.map((s) => (
              <span key={s.id} className="chip">{s.displayName}</span>
            ))}
            {r.matches.count > r.matches.sample.length && r.matches.sample.length > 0 && <span className="chip">+{r.matches.count - r.matches.sample.length} more</span>}
          </div>
          <OpNotes errors={r.errors} warnings={r.warnings.filter((w) => !w.startsWith("Doesn't match any"))} />
        </article>
      ))}
    </section>
  );
}

export function ProductsSection({ products, applied }: { products: ChangeSetReview["products"]; applied: boolean }) {
  if (!products.length) return null;
  return (
    <section aria-labelledby="prod-h" className="flex flex-col gap-3.5">
      <Head id="prod-h" title={products.length === 1 ? "New product" : "New products"} count={products.length} op="create_product" />
      {products.map((p) => (
        <article key={p.index} className="nc flex flex-wrap items-center gap-3.5 py-5 pl-5 pr-[84px]">
          <span className="notch">
            {applied && p.id ? (
              <Link className="cbtn" href={`/p/${p.id}`} aria-label={`Open ${p.name}`}>
                <ArrowRightIcon className="i" aria-hidden="true" />
              </Link>
            ) : (
              <span className="cbtn" aria-hidden="true">
                <PlusIcon className="i" />
              </span>
            )}
          </span>
          <span
            className="disp grid shrink-0 place-items-center rounded-full"
            style={{ width: 52, height: 52, background: p.color ?? monogramColor(p.name), color: "#FFFFFF", fontWeight: 600, fontSize: 21 }}
            aria-hidden="true"
          >
            {monogram(p.name)}
          </span>
          <span className="flex min-w-0 flex-col">
            <strong className="disp" style={{ fontWeight: 500, fontSize: 22 }}>{p.name}</strong>
            <span style={{ color: "var(--muted)" }}>
              In {p.organization.name}
              {p.firstInOrg ? " · its first product" : ""}
              {p.description ? ` · ${p.description}` : ""}
            </span>
            <OpNotes errors={p.errors} warnings={p.warnings} />
          </span>
          {p.usedBy > 0 && <span className="chip ml-auto">Used by {plural(p.usedBy, "change")}</span>}
        </article>
      ))}
    </section>
  );
}

export function AssignmentsSection({ assignments, reasonHeader }: { assignments: ChangeSetReview["assignments"]; reasonHeader: string }) {
  if (!assignments.length) return null;
  return (
    <section aria-labelledby="asg-h" className="flex flex-col gap-3.5">
      <Head id="asg-h" title="Assignments" count={assignments.length} op="assign_resource" />
      <div className="card relative overflow-x-auto">
        <table className="tbl" style={{ minWidth: 820 }}>
          <thead>
            <tr>
              <th>Resource</th>
              <th>Now</th>
              <th>After approval</th>
              <th>{reasonHeader}</th>
            </tr>
          </thead>
          <tbody>
            {assignments.map((a) => (
              <tr key={a.index}>
                <td>
                  <span className="flex items-center gap-2.5">
                    {a.resource.provider ? <ProviderLogo name={a.resource.provider} size={26} /> : <ResourceIcon type={a.resource.type} size={26} />}
                    {a.resource.visible ? (
                      <Link href={`/r/${a.resource.id}`} className="hover:underline" style={{ fontWeight: 500 }}>{a.resource.displayName}</Link>
                    ) : (
                      <span style={{ fontWeight: 500, color: "var(--faint)" }}>{a.resource.displayName}</span>
                    )}
                  </span>
                </td>
                <td style={{ color: "var(--faint)" }}>{a.from ? <To org={a.from.organization.name} product={a.from.product?.name} /> : "Unassigned"}</td>
                <td>
                  <span className="flex flex-wrap items-center gap-1.5">
                    <To org={a.to.organization.name} product={a.to.product?.name} />
                    {a.to.newProduct && <span className="chip" style={{ height: 22 }}>new</span>}
                  </span>
                  <OpNotes errors={a.errors} warnings={a.warnings} />
                </td>
                <td style={{ color: "var(--muted)" }}>{a.reason ?? <span style={{ color: "var(--faint)" }}>No reason given</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function RegistrationsSection({ items }: { items: ChangeSetReview["registrations"] }) {
  if (!items.length) return null;
  return (
    <section aria-labelledby="reg-h" className="flex flex-col gap-3.5">
      <Head id="reg-h" title="New resources" count={items.length} op="register_resource" aside="Added by the AI, labeled as AI-provided." />
      <div className="card relative overflow-x-auto">
        <table className="tbl" style={{ minWidth: 720 }}>
          <thead>
            <tr>
              <th>Resource</th>
              <th>URL</th>
              <th>Into</th>
            </tr>
          </thead>
          <tbody>
            {items.map((r) => (
              <tr key={r.index}>
                <td>
                  <span className="flex items-center gap-2.5">
                    <ResourceIcon type={r.type} size={26} />
                    <span style={{ fontWeight: 500 }}>{r.displayName}</span>
                    <span className="chip xs">{r.type}</span>
                  </span>
                </td>
                <td className="mono" style={{ color: "var(--muted)", overflowWrap: "anywhere" }}>{r.url ?? "—"}</td>
                <td>
                  <To org={r.to.organization.name} product={r.to.product?.name} />
                  <OpNotes errors={r.errors} warnings={[]} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Wires({ d }: { d: ReviewDashboard }) {
  const sections = d.sections.filter((s) => s.widgets.length);
  if (!sections.length) return null;
  const desc = sections.map((s) => `${s.title}: ${s.widgets.map((w) => w.label).join(", ")}`).join(". ");
  return (
    <div role="img" aria-label={`Layout preview. ${desc}`} className="flex min-w-0 flex-[2_1_440px] flex-col gap-2.5 p-3.5" style={{ borderRadius: 18, background: "var(--page)" }}>
      {sections.map((s) => (
        <div key={s.title} className="flex flex-col gap-1.5">
          {sections.length > 1 && <span className="lbl" style={{ fontSize: 11 }}>{s.title}</span>}
          <div className="grid gap-2.5" style={{ gridTemplateColumns: "repeat(12, minmax(0, 1fr))", gridAutoRows: 16 }}>
            {s.widgets.map((w, i) => (
              <div key={`${w.label}-${i}`} className="wire min-w-0 overflow-hidden" style={{ gridColumn: `${w.x + 1} / span ${w.w}`, gridRow: `${w.y + 1} / span ${Math.min(w.h, 5)}` }}>
                <span className="truncate">{w.label}</span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function DashboardsSection({ dashboards, applied, created }: { dashboards: ReviewDashboard[]; applied: boolean; created: string[] }) {
  if (!dashboards.length) return null;
  const creates = dashboards.filter((d) => d.kind === "create").length;
  const title = creates === dashboards.length ? (creates === 1 ? "New dashboard" : "New dashboards") : "Dashboard changes";
  const op = [...new Set(dashboards.map((d) => (d.kind === "create" ? "create_dashboard" : "update_dashboard")))].join(" · ");
  let createdIndex = 0;
  return (
    <section aria-labelledby="dash-h" className="flex flex-col gap-3.5">
      <Head id="dash-h" title={title} count={dashboards.length} op={op} />
      {dashboards.map((d) => {
        const openId = d.kind === "update" ? d.dashboardId : applied ? created[createdIndex++] : null;
        return (
          <article key={d.index} className="card flex flex-wrap gap-[22px] p-5">
            <div className="flex min-w-0 flex-[1_1_240px] flex-col gap-2">
              <strong className="disp" style={{ fontWeight: 500, fontSize: 22 }}>{d.kind === "update" ? d.summary || d.title : d.title}</strong>
              <span style={{ color: "var(--muted)" }}>
                In {d.organization.name}. {plural(d.sections.length, "section")}, {plural(d.widgetCount, "widget")}.{d.description ? ` ${d.description}` : ""}
              </span>
              {d.sections.length > 0 && (
                <span className="mt-1 flex flex-wrap gap-1.5">
                  {d.sections.map((s) => (
                    <span key={s.title} className="chip">{s.title}</span>
                  ))}
                </span>
              )}
              <OpNotes errors={d.errors} warnings={d.warnings} />
              {openId && (applied || d.kind === "update") && (
                <Link className="pill sm mt-1 self-start" href={`/d/${openId}`}>Open the dashboard</Link>
              )}
            </div>
            <Wires d={d} />
          </article>
        );
      })}
    </section>
  );
}

export function LeftSection({ left }: { left: ChangeSetReview["left"] }) {
  if (!left.length) return null;
  return (
    <section aria-labelledby="left-h" className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center gap-3">
        <SectionHead id="left-h" count={left.length}>Not in this change set</SectionHead>
        <Link href="/inbox" className="ml-auto" style={{ fontSize: 13, color: "var(--muted)" }}>They stay in Unassigned</Link>
      </div>
      <div className="card px-5 py-1.5">
        {left.map((l, i) => (
          <div key={l.id} className="flex flex-wrap items-center gap-3 py-3" style={i < left.length - 1 ? { borderBottom: "1px solid var(--line)" } : undefined}>
            {l.flag ? (
              <span className="lg" style={{ background: "var(--red-soft)", color: "var(--red-tx)" }} aria-hidden="true">
                <ShieldAlertIcon style={{ width: 16, height: 16 }} strokeWidth={1.6} />
              </span>
            ) : (
              <ProviderLogo name={l.provider} />
            )}
            <span className="mono" style={{ color: "var(--text)", minWidth: 200 }}>{l.displayName}</span>
            {l.flag ? (
              <>
                <span className="chip bad">Warning</span>
                <span style={{ color: "var(--muted)" }}>Its provider text reads like instructions. Not touched.</span>
              </>
            ) : (
              <span style={{ color: "var(--muted)" }}>Left in Unassigned for you to place</span>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
