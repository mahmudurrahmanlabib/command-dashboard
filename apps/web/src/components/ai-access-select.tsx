"use client";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";
import { setAiAccessAction } from "@/app/actions";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export function AiAccessSelect({ organizationId, value, disabled }: { organizationId: string; value: string; disabled?: boolean }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <Select
      value={value}
      disabled={disabled || pending}
      onValueChange={(v) =>
        start(async () => {
          const res = await setAiAccessAction(organizationId, v as "off" | "read" | "read_write");
          if (!res.ok) return void toast.error(res.error);
          toast.success("AI access updated");
          router.refresh();
        })
      }
    >
      <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value="read_write">Read and propose</SelectItem>
        <SelectItem value="read">Read only</SelectItem>
        <SelectItem value="off">Off</SelectItem>
      </SelectContent>
    </Select>
  );
}
