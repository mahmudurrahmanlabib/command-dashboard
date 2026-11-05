"use client";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { CheckIcon, PlayIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { approveChangeSetAction, rejectChangeSetAction, runRulesAction } from "@/app/actions";
import { Button } from "@/components/ui/button";

export function ReviewActions({ id, operationCount }: { id: string; operationCount: number }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        disabled={pending}
        onClick={() =>
          start(async () => {
            const res = await approveChangeSetAction(id);
            if (!res.ok) return void toast.error(res.error);
            const status = res.data?.status;
            if (status === "applied") toast.success(`Applied ${operationCount} change${operationCount === 1 ? "" : "s"}${res.data?.rulesAssigned ? `. Rules placed ${res.data.rulesAssigned} more resources` : ""}`);
            else toast.warning(status === "conflict" ? "Something changed since this was proposed. Nothing was applied. Ask your AI to redo it." : "This change set is no longer valid. Nothing was applied.");
            router.refresh();
          })
        }
      >
        <CheckIcon /> Approve and apply
      </Button>
      <Button
        variant="outline"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const res = await rejectChangeSetAction(id);
            if (!res.ok) return void toast.error(res.error);
            toast("Rejected. Nothing was changed.");
            router.refresh();
          })
        }
      >
        <XIcon /> Reject
      </Button>
    </div>
  );
}

export function RunRulesButton() {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const res = await runRulesAction();
          if (!res.ok) return void toast.error(res.error);
          toast.success(`Rules placed ${res.data?.assigned ?? 0} resource${res.data?.assigned === 1 ? "" : "s"}`);
          router.refresh();
        })
      }
    >
      <PlayIcon /> Run rules now
    </Button>
  );
}
