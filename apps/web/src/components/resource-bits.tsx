import {
  AppWindowIcon,
  BoxIcon,
  ContainerIcon,
  GitBranchIcon,
  GlobeIcon,
  HeartPulseIcon,
  LinkIcon,
  PuzzleIcon,
  ServerIcon,
  SparklesIcon,
  UserIcon,
  RefreshCwIcon,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export const TYPE_ICON: Record<string, LucideIcon> = {
  application: AppWindowIcon,
  domain: GlobeIcon,
  server: ServerIcon,
  container: ContainerIcon,
  repository: GitBranchIcon,
  monitor: HeartPulseIcon,
  url: LinkIcon,
  service: BoxIcon,
  custom: PuzzleIcon,
};

export const TYPE_LABEL: Record<string, string> = {
  application: "Application",
  domain: "Domain",
  server: "Server",
  container: "Container",
  repository: "Repository",
  monitor: "Monitor",
  url: "Link",
  service: "Service",
  custom: "Other",
};

export function ResourceIcon({ type, className }: { type: string; className?: string }) {
  const Icon = TYPE_ICON[type] ?? PuzzleIcon;
  return <Icon className={cn("size-4 shrink-0", className)} aria-hidden />;
}

/** Where the facts came from. Shown everywhere a resource appears. */
export function ProvenanceBadge({ source, assignedVia }: { source: string; assignedVia?: string | null }) {
  const map = {
    manual: { icon: UserIcon, label: "Added by a person" },
    connector: { icon: RefreshCwIcon, label: "Synced" },
    ai: { icon: SparklesIcon, label: "Added by AI" },
  } as const;
  const item = map[source as keyof typeof map] ?? map.manual;
  const Icon = item.icon;
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" title={assignedVia ? `${item.label} · placed by ${assignedVia}` : item.label}>
      <Icon className="size-3" aria-hidden />
      {item.label}
      {assignedVia === "rule" && <Badge variant="outline" className="h-4 px-1 text-[10px]">rule</Badge>}
      {assignedVia === "ai" && <Badge variant="outline" className="h-4 px-1 text-[10px]">AI-placed</Badge>}
    </span>
  );
}

export function safeHref(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

export function hostOf(url: string | null | undefined) {
  try {
    return url ? new URL(url).host : "";
  } catch {
    return "";
  }
}
