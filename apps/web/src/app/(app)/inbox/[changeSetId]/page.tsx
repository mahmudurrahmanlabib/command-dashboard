import Link from "next/link";
import { notFound } from "next/navigation";
import { CircleAlertIcon, CircleCheckIcon, CircleXIcon, SparklesIcon } from "lucide-react";
import { CommandError, getChangeSet } from "@command/core";
import { ReviewActions } from "@/components/review-actions";
import { StatusBadge } from "@/components/status-badge";
import { requireContext } from "@/lib/session";

export default async function ReviewPage({ params }: { params: Promise<{ changeSetId: string }> }) {
  const { changeSetId } = await params;
  const { ctx, db } = await requireContext();
  const cs = await getChangeSet(db, ctx, changeSetId).catch((e) => {
    if (e instanceof CommandError && e.code === "not_found") notFound();
    throw e;
  });
  const ops = cs.validation.operations;
  const result = cs.result as { created?: Record<string, string[]>; rulesAssigned?: number; revalidation?: typeof cs.validation; reason?: string } | null;
  const reval = result?.revalidation?.operations;
  const isMine = cs.createdByUserId === ctx.principal.userId;

  return (
    <div className="grid max-w-4xl gap-6">
      <Link href="/inbox" className="text-sm text-muted-foreground hover:underline">← Inbox</Link>
      <header className="grid gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{cs.title}</h1>
          <StatusBadge status={cs.status} />
        </div>
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          {cs.createdVia === "mcp" && <SparklesIcon className="size-4 text-brand" />}
          {cs.createdVia === "mcp" ? "Proposed by your AI assistant" : "Proposed in Command"} · {cs.createdAt.toLocaleString()}
          {cs.createdByClientId && <span className="font-mono text-xs">· client {cs.createdByClientId.slice(0, 24)}</span>}
        </p>
        {/* The summary is written by the AI: shown as plain text, never interpreted. */}
        {cs.summary && <p className="whitespace-pre-wrap rounded-xl border bg-muted/30 p-4 text-sm">{cs.summary}</p>}
      </header>

      <ol className="grid gap-2">
        {ops.map((o, i) => {
          const live = reval?.[i];
          const errors = live?.errors.length ? live.errors : o.errors;
          const ok = live ? live.ok : o.ok;
          const reason = (o.detail as { reason?: string } | undefined)?.reason;
          const sample = (o.detail as { matchesNow?: { count: number; sample: { id: string; displayName: string }[] } } | undefined)?.matchesNow;
          return (
            <li key={i} className="rounded-xl border bg-card p-4">
              <div className="flex items-start gap-3">
                {ok ? <CircleCheckIcon className="mt-0.5 size-4 shrink-0 text-success" /> : <CircleXIcon className="mt-0.5 size-4 shrink-0 text-destructive" />}
                <div className="min-w-0 flex-1">
                  <div className="text-sm">{o.summary || o.op}</div>
                  <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">{o.op}</div>
                  {reason && <p className="mt-2 text-xs text-muted-foreground">Why: {reason}</p>}
                  {sample && sample.count > 0 && (
                    <p className="mt-2 text-xs text-muted-foreground">Matches now: {sample.sample.map((s) => s.displayName).join(", ")}{sample.count > sample.sample.length ? ` and ${sample.count - sample.sample.length} more` : ""}</p>
                  )}
                  {o.warnings.map((w) => (
                    <p key={w} className="mt-2 flex items-center gap-1.5 text-xs text-warning"><CircleAlertIcon className="size-3.5" /> {w}</p>
                  ))}
                  {errors.map((e) => (
                    <p key={e} className="mt-2 text-xs text-destructive">{e}</p>
                  ))}
                </div>
              </div>
            </li>
          );
        })}
      </ol>

      {cs.status === "pending" && isMine && (
        <div className="sticky bottom-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-background/95 p-4 shadow-lg backdrop-blur">
          <p className="text-sm text-muted-foreground">Approving re-checks everything against the current state, then applies it all in one step. Dashboard changes can be undone from version history.</p>
          <ReviewActions id={cs.id} operationCount={ops.length} />
        </div>
      )}
      {cs.status === "applied" && result?.created && (
        <p className="rounded-xl border bg-success/10 p-4 text-sm">
          Applied. {Object.entries(result.created).filter(([, v]) => v.length).map(([k, v]) => `${v.length} ${k}${v.length === 1 ? "" : "s"} created`).join(", ") || "Assignments updated"}.
          {result.rulesAssigned ? ` Rules placed ${result.rulesAssigned} resources.` : ""}
          {result.created.dashboard?.[0] && <> <Link className="underline" href={`/d/${result.created.dashboard[0]}`}>Open the dashboard</Link></>}
        </p>
      )}
    </div>
  );
}
