"use client";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { PlayIcon } from "lucide-react";
import { toast } from "sonner";
import { runRulesAction } from "@/app/actions";

/** Runs every enabled rule over the unassigned resources now, instead of waiting for the next sync. */
export function RunRulesButton({ waiting }: { waiting: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className="pill solid"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const res = await runRulesAction();
          if (!res.ok) return void toast.error(res.error);
          const n = res.data?.assigned ?? 0;
          toast.success(n ? `Placed ${n} resource${n === 1 ? "" : "s"}` : "Nothing new to place");
          router.refresh();
        })
      }
      title={waiting ? `${waiting} unassigned resource${waiting === 1 ? "" : "s"} match a rule` : undefined}
    >
      <PlayIcon aria-hidden="true" />
      {pending ? "Running…" : "Run rules now"}
    </button>
  );
}
