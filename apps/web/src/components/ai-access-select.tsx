"use client";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";
import { setAiAccessAction } from "@/app/actions";
import { AI_ACCESS_LABEL } from "@/components/admin/labels";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";


export function AiAccessSelect({ organizationId, organizationName, value, disabled }: { organizationId: string; organizationName?: string; value: string; disabled?: boolean }) {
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
          toast.success(`AI access${organizationName ? ` for ${organizationName}` : ""}: ${AI_ACCESS_LABEL[v] ?? v}`);
          router.refresh();
        })
      }
    >
      <SelectTrigger
        aria-label={`AI access${organizationName ? ` for ${organizationName}` : ""}`}
        className="h-[38px] w-[184px] rounded-full border-line2 bg-transparent px-4 text-[13px] font-medium"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="read_write">Read and propose</SelectItem>
        <SelectItem value="read">Read only</SelectItem>
        <SelectItem value="off">Off</SelectItem>
      </SelectContent>
    </Select>
  );
}
