import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeftIcon, ChevronRightIcon } from "lucide-react";
import { CommandError, getChangeSetReview, type ChangeSetReview } from "@command/core";
import { ago, hhmm } from "@/components/cmd/primitives";
import { CopyButton } from "@/components/organize/copy-button";
import { AssistantAvatar } from "@/components/organize/proposal-card";
import { ReviewTabs } from "@/components/organize/review-tabs";
import {
  AssignmentsSection,
  DashboardsSection,
  LeftSection,
  OpNotes,
  ProductsSection,
  RegistrationsSection,
  RulesSection,
} from "@/components/organize/review-sections";
import { plural, whenLabel } from "@/components/organize/bits";
import { ReviewDecision, ReviewHeaderActions } from "@/components/review-actions";
import { StatusChip as StatusBadge } from "@/components/organize/status-chip";
import { OrgScope } from "@/components/shell/org-scope";
import { TopBar } from "@/components/shell/top-bar";
import { getShellData } from "@/lib/shell-data";

export async function generateMetadata({ params }: { params: Promise<{ changeSetId: string }> }) {
  const { changeSetId } = await params;
  return { title: `Review ${changeSetId}` };
}

function dayLabel(d: Date) {
  const now = new Date();
  const today = d.toDateString() === now.toDateString();
  const yesterday = new Date(now.getTime() - 86_400_000).toDateString() === d.toDateString();
  const rel = ago(d);
  if (today || yesterday) return `${today ? "Today" : "Yesterday"}, ${rel}`;
  const date = d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  return rel.endsWith("ago") ? `${date}, ${rel}` : date;
}

function statusLabel(r: ChangeSetReview) {
  const cs = r.changeSet;
  const by = r.reviewer?.name ?? "someone";
  switch (cs.status) {
    case "pending":
      return r.isMine ? "Waiting for your approval" : `Waiting for ${r.proposer.name}’s approval`;
    case "applied":
      return `Applied ${whenLabel(r.appliedAt ?? r.reviewedAt) ?? ""} by ${by}`;
    case "rejected":
      return `Rejected ${whenLabel(r.reviewedAt) ?? ""} by ${by}`;
    case "conflict":
      return "Conflict: nothing was applied";
    case "invalid":
      return r.reviewedAt ? "No longer valid: nothing was applied" : "Invalid: it can’t be applied";
    default:
      return cs.status;
  }
}

export default async function ReviewChangeSetPage({ params }: { params: Promise<{ changeSetId: string }> }) {
  const { changeSetId } = await params;
  const { ctx, db } = await getShellData();
  const review = await getChangeSetReview(db, ctx, changeSetId).catch((e) => {
    if (e instanceof CommandError && e.code === "not_found") notFound();
    throw e;
  });
  const cs = review.changeSet;
  const pending = cs.status === "pending";
  const applied = cs.status === "applied";
  const changes = review.validation.total;
  const viaAi = cs.createdVia === "mcp";
  const who = review.assistant ?? review.proposer.name;
  const approveHint = review.isMine ? undefined : `Only ${review.proposer.name} can approve what their AI proposed.`;

  const all = [...review.rules, ...review.products, ...review.assignments, ...review.registrations, ...review.dashboards, ...review.unknown];
  const liveErrors = all.reduce((s, o) => s + o.errors.length, 0);
  const failed = cs.status === "conflict" || cs.status === "invalid" || cs.status === "failed";
  const validCount = failed ? all.filter((o) => o.ok).length : review.validation.valid;
  const valid = !failed && review.validation.ok;
  const aiOk = review.organizations.filter((o) => o.aiAccess === "read_write").length;
  const orgCount = review.organizations.length;

  // Rules, products and dashboards only when the change set has some; resources and "left" always.
  const impact = [
    { n: review.impact.organized, chip: pending || applied ? "organized" : "proposed", tone: pending || applied ? "ok" : "", label: "Resources" },
    ...(review.impact.rules ? [{ n: review.impact.rules, chip: "every sync", tone: "rule", label: review.impact.rules === 1 ? "Rule" : "Rules" }] : []),
    ...(review.impact.products ? [{ n: review.impact.products, chip: "new", tone: "", label: review.impact.products === 1 ? "Product" : "Products" }] : []),
    ...(review.impact.dashboards
      ? [{ n: review.impact.dashboards, chip: review.dashboards.every((d) => d.kind === "create") ? "new" : "changed", tone: "", label: review.impact.dashboards === 1 ? "Dashboard" : "Dashboards" }]
      : []),
    ...(review.impact.left === null ? [] : [{ n: review.impact.left, chip: "for you", tone: "hot", label: "Left" }]),
  ];

  const raw = JSON.stringify({ title: cs.title, summary: cs.summary ?? undefined, idempotencyKey: review.idempotencyKey ?? undefined, operations: review.operations }, null, 2);

  return (
    <>
      <OrgScope orgId={null} />
      <TopBar>
        <nav aria-label="Breadcrumb" className="flex min-w-0 flex-wrap items-center gap-2" style={{ color: "var(--muted)" }}>
          <Link href="/inbox" className="hover:text-[var(--text)]">Organize</Link>
          <ChevronRightIcon className="i" style={{ width: 14, height: 14 }} aria-hidden="true" />
          <Link href="/review" className="hover:text-[var(--text)]">Review</Link>
          <ChevronRightIcon className="i" style={{ width: 14, height: 14 }} aria-hidden="true" />
          <span className="mono truncate" style={{ color: "var(--text)" }} aria-current="page">{cs.id}</span>
        </nav>
      </TopBar>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-4 px-[14px] pb-[10px] pt-[26px]">
        <Link className="cbtn" href="/inbox" aria-label="Back to Unassigned">
          <ArrowLeftIcon className="i" aria-hidden="true" />
        </Link>
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="self-start">
            <StatusBadge status={cs.status} label={statusLabel(review)} />
          </span>
          <h1 className="disp m-0" style={{ fontSize: "clamp(28px, 3.2vw, 38px)", fontWeight: 600, lineHeight: 1.05 }}>{cs.title}</h1>
        </div>
        {pending && (
          <div className="ml-auto">
            <ReviewHeaderActions id={cs.id} changes={changes} canApprove={review.canApprove} canReject={review.canReject} approveHint={approveHint} />
          </div>
        )}
      </div>

      <div className="flex max-w-[1180px] flex-col gap-[26px] px-[14px] pt-[18px]">
        <Outcome review={review} who={who} />

        <div className="grid gap-3.5" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))" }}>
          <div className="card flex items-center gap-3 px-[18px] py-4">
            <AssistantAvatar assistant={review.assistant} size={44} />
            <span className="flex min-w-0 flex-col gap-px">
              <span className="lbl">Proposed by</span>
              <span style={{ fontWeight: 600 }}>{viaAi ? `${who} over MCP` : `${review.proposer.name} in Command`}</span>
              <span style={{ fontSize: 12.5, color: "var(--muted)" }}>
                {viaAi ? `as ${review.proposer.name}` : "by hand"}
                {viaAi && review.clientName && review.clientName !== who ? ` · client “${review.clientName}”` : ""}
              </span>
            </span>
          </div>
          <div className="card flex flex-col gap-px px-[18px] py-4">
            <span className="lbl">When</span>
            <span className="disp" style={{ fontSize: 22, fontWeight: 500 }}>{hhmm(cs.createdAt)}</span>
            <span style={{ fontSize: 12.5, color: "var(--muted)" }}>{dayLabel(cs.createdAt)}</span>
          </div>
          <div
            className="card flex flex-col gap-px px-[18px] py-4"
            style={valid ? { borderColor: "var(--green-line)", boxShadow: "0 0 24px -8px var(--green-glow)" } : { borderColor: "var(--red-line)" }}
          >
            <span className="lbl">{failed ? "Re-checked at approval" : "Validation"}</span>
            <span className="disp" style={{ fontSize: 22, fontWeight: 500, color: valid ? "var(--green-tx)" : "var(--red-tx)" }}>
              {validCount} / {changes} valid
            </span>
            <span style={{ fontSize: 12.5, color: "var(--muted)" }}>
              {failed || !valid
                ? `${plural(failed ? liveErrors : review.validation.errors, "error")}, so it can’t be applied`
                : review.validation.warnings
                  ? `${plural(review.validation.warnings, "warning")}, nothing blocking`
                  : "No warnings"}
            </span>
          </div>
          <div className="card flex flex-col gap-px px-[18px] py-4">
            <span className="lbl">Touches</span>
            <span className="disp" style={{ fontSize: 22, fontWeight: 500 }}>{plural(orgCount, "organization")}</span>
            <span style={{ fontSize: 12.5, color: "var(--muted)" }} title={review.organizations.map((o) => o.name).join(", ")}>
              {viaAi ? (aiOk === orgCount ? (orgCount === 1 ? "AI may propose there" : `AI may propose in all ${orgCount}`) : `AI may propose in ${aiOk} of ${orgCount}`) : review.organizations.map((o) => o.name).join(", ")}
            </span>
          </div>
        </div>

        {cs.summary && (
          <section aria-labelledby="note-h" className="card flex gap-3.5 px-[22px] py-5">
            <AssistantAvatar assistant={review.assistant} size={40} />
            <div className="flex min-w-0 flex-col gap-1.5">
              <h2 id="note-h" className="lbl m-0">
                {viaAi ? `${who}’s note · written by the AI, shown as text` : `Note from ${review.proposer.name}`}
              </h2>
              <blockquote className="m-0 whitespace-pre-wrap" style={{ color: "var(--text)", lineHeight: 1.6, fontSize: 15, overflowWrap: "anywhere" }}>{cs.summary}</blockquote>
            </div>
          </section>
        )}

        <section aria-label="Impact" className="flex flex-wrap gap-x-10 gap-y-5 px-1 pt-1">
          {impact.map((s) => (
            <div key={s.label} className="stat">
              <span className="n">{s.n}</span>
              <span className="t">
                <span className={`chip xs ${s.tone}`}>{s.chip}</span>
                {s.label}
              </span>
            </div>
          ))}
        </section>

        <ReviewTabs
          count={changes}
          changes={
            <div className="flex flex-col gap-[30px]">
              <RulesSection rules={review.rules} />
              <ProductsSection products={review.products} applied={applied} />
              <AssignmentsSection assignments={review.assignments} reasonHeader={viaAi ? `${who}’s reason` : "Reason"} />
              <RegistrationsSection items={review.registrations} />
              <DashboardsSection dashboards={review.dashboards} applied={applied} created={review.result.created?.dashboard ?? []} />
              {review.unknown.length > 0 && (
                <section aria-labelledby="other-h" className="flex flex-col gap-3.5">
                  <h2 id="other-h" className="shead">Operations that didn’t validate <b>{review.unknown.length}</b></h2>
                  <div className="card flex flex-col gap-3 p-5">
                    {review.unknown.map((u) => (
                      <div key={u.index} className="flex flex-col gap-1">
                        <span className="op">operation {u.index + 1}</span>
                        <OpNotes errors={u.errors} warnings={u.warnings} />
                      </div>
                    ))}
                  </div>
                </section>
              )}
              <LeftSection left={review.left} />
            </div>
          }
          raw={
            <section className="card overflow-hidden" aria-label="Raw proposal">
              <div className="flex flex-wrap items-center gap-2.5 px-[18px] py-3" style={{ borderBottom: "1px solid var(--line)" }}>
                <span style={{ fontSize: 13, color: "var(--muted)" }}>
                  What {who} sent, as stored: {plural(changes, "operation")}, with $refs already resolved to ids.
                </span>
                <CopyButton text={raw} className="pill ml-auto" style={{ minHeight: 34, padding: "0 12px" }} />
              </div>
              <pre className="mono m-0 overflow-x-auto p-[18px]" style={{ lineHeight: 1.6, color: "var(--text)", maxHeight: 640 }}>{raw}</pre>
            </section>
          }
        />

        {pending && (
          <ReviewDecision
            id={cs.id}
            changes={changes}
            assistant={who}
            proposedAt={hhmm(cs.createdAt)}
            canApprove={review.canApprove}
            canReject={review.canReject}
            approveHint={approveHint}
          />
        )}
      </div>
    </>
  );
}

/** What happened to a change set that isn't pending any more. */
function Outcome({ review, who }: { review: ChangeSetReview; who: string }) {
  const cs = review.changeSet;
  if (cs.status === "applied") {
    const created = review.result.created ?? {};
    const parts = Object.entries(created)
      .filter(([, v]) => v.length)
      .map(([k, v]) => plural(v.length, k === "rule" ? "rule" : k === "product" ? "product" : k === "dashboard" ? "dashboard" : "resource"));
    const dash = created.dashboard?.[0];
    return (
      <section className="card flex flex-wrap items-center gap-3 px-5 py-4" style={{ borderColor: "var(--green-line)" }} aria-label="Outcome">
        <span className="dot ok" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          Applied {whenLabel(review.appliedAt ?? review.reviewedAt)} by {review.reviewer?.name ?? "someone"}.{" "}
          {parts.length ? `Created ${parts.join(", ")}.` : "Assignments updated."}
          {review.result.rulesAssigned ? ` Rules placed ${plural(review.result.rulesAssigned, "resource")}.` : ""}
        </span>
        {dash && <Link className="pill sm" href={`/d/${dash}`}>Open the dashboard</Link>}
      </section>
    );
  }
  if (cs.status === "rejected") {
    return (
      <section className="card flex flex-col gap-1 px-5 py-4" aria-label="Outcome">
        <span>Rejected {whenLabel(review.reviewedAt)} by {review.reviewer?.name ?? "someone"}. Nothing was changed.</span>
        {review.result.reason && (
          <span style={{ color: "var(--muted)" }}>
            Note to {who}: <span style={{ color: "var(--text)" }}>{review.result.reason}</span>
          </span>
        )}
      </section>
    );
  }
  if (cs.status === "conflict" || cs.status === "invalid" || cs.status === "failed") {
    return (
      <section className="card flex flex-col gap-1 px-5 py-4" style={{ borderColor: cs.status === "conflict" ? "var(--amber-line, var(--red-line))" : "var(--red-line)" }} aria-label="Outcome">
        <span style={{ fontWeight: 500 }}>Nothing was applied.</span>
        <span style={{ color: "var(--muted)" }}>
          {cs.status === "conflict"
            ? `Something changed after ${who} proposed this, so the re-check failed. The operations marked below explain what. Ask ${who} to propose it again.`
            : review.reviewedAt
              ? `When it was re-checked at approval, some operations no longer passed. They’re marked below. Ask ${who} to propose it again.`
              : `Some operations didn’t pass validation, so it can’t be approved. They’re marked below. ${who} can fix them and propose again.`}
        </span>
      </section>
    );
  }
  return null;
}
