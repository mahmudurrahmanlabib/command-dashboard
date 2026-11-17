"use client";
/**
 * Approve / Reject for a change set, and the "Run rules now" button on the
 * Unassigned inbox. The buttons only call server actions; core decides
 * whether this person may approve (human-only, proposer only) or reject.
 */
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { CheckIcon, RefreshCwIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { approveChangeSetAction, rejectChangeSetAction, runRulesAction } from "@/app/actions";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function useDecision(id: string, changes: number) {
  const [pending, start] = useTransition();
  const router = useRouter();
  const approve = () =>
    start(async () => {
      const res = await approveChangeSetAction(id);
      if (!res.ok) return void toast.error(res.error);
      const status = res.data?.status;
      if (status === "applied") {
        toast.success(`Applied ${plural(changes, "change")}${res.data?.rulesAssigned ? `. Rules placed ${plural(res.data.rulesAssigned, "more resource")}` : ""}.`);
      } else {
        toast.warning(
          status === "conflict"
            ? "Something changed since this was proposed, so nothing was applied. Ask your AI to propose it again."
            : "This change set is no longer valid, so nothing was applied.",
        );
      }
      router.refresh();
    });
  const reject = (reason?: string) =>
    start(async () => {
      const res = await rejectChangeSetAction(id, reason?.trim() ? reason.trim().slice(0, 500) : undefined);
      if (!res.ok) return void toast.error(res.error);
      toast("Rejected. Nothing was changed.");
      router.refresh();
    });
  return { pending, approve, reject };
}

/** The two buttons in the review header. */
export function ReviewHeaderActions({ id, changes, canApprove, canReject, approveHint }: { id: string; changes: number; canApprove: boolean; canReject: boolean; approveHint?: string }) {
  const { pending, approve, reject } = useDecision(id, changes);
  return (
    <div className="flex flex-wrap gap-2">
      {canReject && (
        <button type="button" className="pill bad" disabled={pending} onClick={() => reject()}>
          <XIcon className="i" aria-hidden="true" />
          Reject
        </button>
      )}
      <button type="button" className="pill solid" disabled={pending || !canApprove} title={canApprove ? undefined : approveHint} onClick={approve}>
        <CheckIcon className="i" aria-hidden="true" />
        Approve and apply {plural(changes, "change")}
      </button>
    </div>
  );
}

/** The decision bar at the end of a pending change set, with an optional note sent back with a rejection. */
export function ReviewDecision({
  id,
  changes,
  assistant,
  proposedAt,
  canApprove,
  canReject,
  approveHint,
}: {
  id: string;
  changes: number;
  assistant: string;
  proposedAt: string;
  canApprove: boolean;
  canReject: boolean;
  approveHint?: string;
}) {
  const { pending, approve, reject } = useDecision(id, changes);
  const [note, setNote] = useState("");
  const noteId = useId();
  return (
    <section
      aria-label="Decision"
      className="flex flex-wrap items-center gap-3.5 py-3 pl-5 pr-3"
      style={{ borderRadius: 30, background: "var(--card)", border: "1px solid var(--line2)" }}
    >
      <p className="m-0 min-w-0 flex-[1_1_360px]" style={{ color: "var(--muted)", fontSize: 13.5 }}>
        Approving applies all {plural(changes, "change")} in one step. Command re-checks each one with {assistant}’s permissions first. If anything changed since {proposedAt}, nothing is applied.
        {!canApprove && approveHint ? ` ${approveHint}` : ""}
      </p>
      {canReject && (
        <label
          htmlFor={noteId}
          className="flex min-h-12 min-w-0 flex-[1_1_260px] items-center gap-2 px-4"
          style={{ borderRadius: 999, background: "var(--page)", border: "1px solid var(--line)" }}
        >
          <span className="sr-only">Note to {assistant}, sent with a rejection (optional)</span>
          <input
            id={noteId}
            type="text"
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
            placeholder={`Note to ${assistant} if you reject (optional)`}
            className="min-w-0 flex-1 border-0 bg-transparent outline-none"
            style={{ font: "inherit", color: "var(--text)" }}
          />
        </label>
      )}
      <div className="flex gap-2">
        {canReject && (
          <button
            type="button"
            className="cbtn"
            aria-label="Reject"
            title="Reject"
            disabled={pending}
            onClick={() => reject(note)}
            style={{ width: 52, height: 52, background: "var(--red)", borderColor: "var(--red)", color: "#FFFFFF" }}
          >
            <XIcon className="i" aria-hidden="true" />
          </button>
        )}
        <button type="button" className="pill solid" disabled={pending || !canApprove} onClick={approve} style={{ minHeight: 52, padding: "0 22px" }}>
          <CheckIcon className="i" aria-hidden="true" />
          Approve {plural(changes, "change")}
        </button>
      </div>
    </section>
  );
}

/**
 * Connectors sync on their own schedule; this runs the classification rules
 * over Unassigned right now. Labeled for what it does.
 */
export function RunRulesButton({ className = "pill solid" }: { className?: string }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <button
      type="button"
      className={className}
      disabled={pending}
      title="Connectors sync on their own schedule. This runs your rules over Unassigned now."
      onClick={() =>
        start(async () => {
          const res = await runRulesAction();
          if (!res.ok) return void toast.error(res.error);
          const n = res.data?.assigned ?? 0;
          toast.success(n ? `Rules placed ${plural(n, "resource")}.` : "Rules ran. Nothing new matched.");
          router.refresh();
        })
      }
    >
      <RefreshCwIcon className={`i${pending ? " animate-spin" : ""}`} aria-hidden="true" />
      Run rules now
    </button>
  );
}
