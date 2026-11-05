import { Badge } from "@/components/ui/badge";

const STYLES: Record<string, string> = {
  pending: "bg-brand-soft text-brand border-transparent",
  applied: "bg-success/15 text-success border-transparent",
  rejected: "bg-muted text-muted-foreground border-transparent",
  invalid: "bg-destructive/10 text-destructive border-transparent",
  conflict: "bg-warning/15 text-warning border-transparent",
  failed: "bg-destructive/10 text-destructive border-transparent",
};

export function StatusBadge({ status }: { status: string }) {
  return <Badge variant="outline" className={`capitalize ${STYLES[status] ?? ""}`}>{status}</Badge>;
}
