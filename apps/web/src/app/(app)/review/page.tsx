import Link from "next/link";
import { ArrowLeftIcon, BotIcon, ChevronRightIcon } from "lucide-react";
import { listChangeSetsForReview, type ChangeSetListItem } from "@command/core";
import { Crumbs, PageBody, PageHeader, PageTitle, SectionHead, Stat } from "@/components/cmd/primitives";
import { AssistantAvatar, ProposalCard, proposalTitle, proposedMeta } from "@/components/organize/proposal-card";
import { plural, whenLabel } from "@/components/organize/bits";
import { StatusChip as StatusBadge } from "@/components/organize/status-chip";
import { OrgScope } from "@/components/shell/org-scope";
import { TopBar } from "@/components/shell/top-bar";
import { getShellData } from "@/lib/shell-data";

export const metadata = { title: "Review" };

function contents(c: ChangeSetListItem) {
  const parts = [
    c.rules && plural(c.rules, "new rule"),
    c.products && plural(c.products, "new product"),
    c.assignments && plural(c.assignments, "assignment"),
    c.dashboards && plural(c.dashboards, "dashboard"),
  ].filter(Boolean) as string[];
  if (!parts.length) return "";
  return parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

export default async function ReviewListPage() {
  const { ctx, db } = await getShellData();
  const items = await listChangeSetsForReview(db, ctx, { limit: 100 });
  const pending = items.filter((c) => c.status === "pending");
  const history = items.filter((c) => c.status !== "pending");
  const applied = history.filter((c) => c.status === "applied").length;
  const rejected = history.filter((c) => c.status === "rejected").length;

  return (
    <>
      <OrgScope orgId={null} />
      <TopBar>
        <Crumbs items={[{ label: "Organize", href: "/inbox" }, { label: "Review" }]} />
      </TopBar>
      <PageHeader
        stats={
          <>
            <Stat value={pending.length} badge={pending.length ? "waiting" : undefined} tone="hot" label="To review" />
            <Stat value={applied} label="Applied" />
            <Stat value={rejected} label="Rejected" />
          </>
        }
      >
        <Link className="cbtn" href="/inbox" aria-label="Back to Unassigned">
          <ArrowLeftIcon className="i" aria-hidden="true" />
        </Link>
        <PageTitle>Review</PageTitle>
      </PageHeader>

      <PageBody className="gap-[26px]">
        {items.length === 0 ? (
          <section className="card flex flex-wrap items-center gap-5 p-6">
            <span className="ri" style={{ width: 52, height: 52, borderRadius: 16 }} aria-hidden="true">
              <BotIcon className="i" style={{ width: 22, height: 22 }} />
            </span>
            <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-1">
              <h2 className="disp m-0" style={{ fontSize: 21, fontWeight: 500 }}>Nothing to review yet</h2>
              <p className="m-0" style={{ color: "var(--muted)" }}>
                Ask your AI to organize your resources. Whatever it proposes lands here as a change set, and nothing changes until you approve it.
              </p>
            </div>
            <Link className="pill solid" href="/settings/ai">Settings › Connect your AI</Link>
          </section>
        ) : (
          <>
            <section aria-labelledby="pending-h" className="flex flex-col gap-3.5">
              <SectionHead id="pending-h" count={pending.length} className="self-start">Waiting for review</SectionHead>
              {pending.length === 0 ? (
                <div className="nc dashed flex flex-wrap items-center gap-3 px-[22px] py-5" style={{ color: "var(--muted)" }}>
                  <span className="min-w-0 flex-1">Nothing is waiting. When your AI proposes changes, they show up here.</span>
                  <Link className="pill sm" href="/settings/ai">Connect your AI</Link>
                </div>
              ) : (
                pending.map((c) => (
                  <ProposalCard
                    key={c.id}
                    href={c.reviewPath}
                    assistant={c.assistant}
                    title={proposalTitle({ assistant: c.assistant, proposerName: c.proposerName, changes: c.changes })}
                    sentence={[`“${c.title}”`, contents(c)].filter(Boolean).join(": ") + (c.organizations.length ? `. Touches ${c.organizations.join(", ")}.` : ".")}
                    meta={proposedMeta({ when: whenLabel(c.createdAt) ?? "", via: c.via, proposerName: c.proposerName, assistant: c.assistant }) + (c.isMine ? "" : ". Only they can approve it")}
                  />
                ))
              )}
            </section>

            {history.length > 0 && (
              <section aria-labelledby="history-h" className="flex flex-col gap-3.5">
                <SectionHead id="history-h" count={history.length} className="self-start">History</SectionHead>
                <div className="card relative overflow-x-auto">
                  <table className="tbl" style={{ minWidth: 820 }}>
                    <thead>
                      <tr>
                        <th>Change set</th>
                        <th>Proposed by</th>
                        <th>Changes</th>
                        <th>Outcome</th>
                        <th style={{ width: 52 }}><span className="sr-only">Open</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.map((c) => (
                        <tr key={c.id}>
                          <td>
                            <span className="flex min-w-0 flex-col">
                              <Link href={c.reviewPath} className="hover:underline" style={{ fontWeight: 500 }}>{c.title}</Link>
                              <span className="mono" style={{ color: "var(--faint)" }}>{c.id}</span>
                            </span>
                          </td>
                          <td>
                            <span className="flex items-center gap-2.5">
                              <AssistantAvatar assistant={c.assistant} size={30} />
                              <span className="flex flex-col">
                                <span>{c.via === "mcp" ? `${c.assistant ?? "AI"} as ${c.proposerName}` : c.proposerName}</span>
                                <span style={{ fontSize: 12.5, color: "var(--faint)" }}>{whenLabel(c.createdAt)}</span>
                              </span>
                            </span>
                          </td>
                          <td style={{ color: "var(--muted)" }}>
                            <span style={{ color: "var(--text)" }}>{plural(c.changes, "change")}</span>
                            {contents(c) && <span className="block" style={{ fontSize: 12.5 }}>{contents(c)}</span>}
                          </td>
                          <td>
                            <span className="flex flex-col items-start gap-1">
                              <StatusBadge status={c.status} size="xs" />
                              <span style={{ fontSize: 12.5, color: "var(--muted)" }}>
                                {c.reviewerName ? `by ${c.reviewerName}, ${whenLabel(c.appliedAt ?? c.reviewedAt)}` : "Never reviewed"}
                              </span>
                            </span>
                          </td>
                          <td>
                            <Link className="cbtn" href={c.reviewPath} aria-label={`Open ${c.title}`} style={{ width: 36, height: 36 }}>
                              <ChevronRightIcon className="i" aria-hidden="true" />
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </>
        )}
      </PageBody>
    </>
  );
}
