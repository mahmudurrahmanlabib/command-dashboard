import Link from "next/link";
import { BotIcon, ChevronRightIcon } from "lucide-react";
import { getOrganizingContext, listChangeSets, searchResources } from "@command/core";
import { ResourceList } from "@/components/resource-row";
import { RunRulesButton } from "@/components/review-actions";
import { StatusBadge } from "@/components/status-badge";
import { requireContext } from "@/lib/session";

export const metadata = { title: "Inbox" };

export default async function InboxPage() {
  const { ctx, db } = await requireContext();
  const [changeSets, unassigned, organizing] = await Promise.all([
    listChangeSets(db, ctx, { limit: 50 }),
    searchResources(db, ctx, { unassigned: true, limit: 100 }),
    getOrganizingContext(db, ctx),
  ]);
  const pending = changeSets.filter((c) => c.status === "pending");
  const history = changeSets.filter((c) => c.status !== "pending");

  return (
    <div className="grid gap-10">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Inbox</h1>
        <p className="mt-1 text-muted-foreground">Review what your AI proposes and place what connectors discover. Nothing changes without your approval.</p>
      </header>

      <section className="grid gap-3">
        <h2 className="text-sm font-medium text-muted-foreground">Waiting for review</h2>
        {pending.length === 0 ? (
          <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
            <BotIcon className="mx-auto mb-2 size-6" />
            Nothing to review. Ask your AI to organize your resources, and its proposal will show up here.{" "}
            <Link href="/settings/ai" className="text-foreground underline">Connect your AI</Link>
          </div>
        ) : (
          <ChangeSetList items={pending} />
        )}
      </section>

      <section id="unassigned" className="grid gap-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-medium text-muted-foreground">Unassigned <span className="text-foreground">{unassigned.total}</span></h2>
          {organizing.connections.length > 0 && <RunRulesButton />}
        </div>
        <ResourceList resources={unassigned.items} empty="Everything discovered has a home." />
        {unassigned.total > 0 && (
          <p className="text-xs text-muted-foreground">
            Try asking your AI: “Organize my unassigned resources in Command. Use rules where they share an account, host or label, and leave anything uncertain unassigned.”
          </p>
        )}
      </section>

      {history.length > 0 && (
        <section className="grid gap-3">
          <h2 className="text-sm font-medium text-muted-foreground">History</h2>
          <ChangeSetList items={history} />
        </section>
      )}
    </div>
  );
}

function ChangeSetList({ items }: { items: Awaited<ReturnType<typeof listChangeSets>> }) {
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {items.map((c) => (
        <li key={c.id}>
          <Link href={c.reviewPath} className="flex items-center gap-3 px-4 py-3 hover:bg-accent/50">
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{c.title}</div>
              <div className="text-xs text-muted-foreground">
                {c.validation.operations.length} change{c.validation.operations.length === 1 ? "" : "s"} ·{" "}
                {c.createdVia === "mcp" ? `proposed by AI (${c.createdByClientId?.slice(0, 18) ?? "client"})` : "proposed in Command"} · {c.createdAt.toLocaleString()}
              </div>
            </div>
            <StatusBadge status={c.status} />
            <ChevronRightIcon className="size-4 text-muted-foreground" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
