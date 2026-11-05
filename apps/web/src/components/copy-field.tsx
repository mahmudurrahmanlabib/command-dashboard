"use client";
import { CopyIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export function CopyField({ value, multiline }: { value: string; multiline?: boolean }) {
  return (
    <div className="flex min-w-0 items-start gap-2">
      {multiline ? (
        <pre className="min-w-0 flex-1 overflow-x-auto whitespace-pre-wrap rounded-lg border bg-muted/40 px-3 py-2 font-mono text-xs">{value}</pre>
      ) : (
        <code className="block min-w-0 flex-1 truncate rounded-lg border bg-muted/40 px-3 py-2 font-mono text-sm">{value}</code>
      )}
      <Button variant="outline" size="icon" aria-label="Copy" onClick={() => { navigator.clipboard.writeText(value); toast.success("Copied"); }}>
        <CopyIcon />
      </Button>
    </div>
  );
}
