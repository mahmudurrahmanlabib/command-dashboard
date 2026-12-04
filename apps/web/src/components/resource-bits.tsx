import {
  AppWindowIcon,
  BotIcon,
  KeyRoundIcon,
  BoxIcon,
  ContainerIcon,
  GitBranchIcon,
  GlobeIcon,
  PanelsTopLeftIcon,
  HeartPulseIcon,
  LinkIcon,
  PuzzleIcon,
  ServerIcon,
  SparklesIcon,
  UserIcon,
  RefreshCwIcon,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

export const TYPE_ICON: Record<string, LucideIcon> = {
  application: AppWindowIcon,
  website: PanelsTopLeftIcon,
  domain: GlobeIcon,
  server: ServerIcon,
  container: ContainerIcon,
  repository: GitBranchIcon,
  monitor: HeartPulseIcon,
  url: LinkIcon,
  service: BoxIcon,
  custom: PuzzleIcon,
  agent: BotIcon,
  account: KeyRoundIcon,
};

export const TYPE_LABEL: Record<string, string> = {
  application: "Application",
  website: "Website",
  domain: "Domain",
  server: "Server",
  container: "Container",
  repository: "Repository",
  monitor: "Monitor",
  url: "Link",
  service: "Service",
  custom: "Other",
  agent: "Agent",
  account: "Cloud account",
};

export function ResourceIcon({ type, className }: { type: string; className?: string }) {
  const Icon = TYPE_ICON[type] ?? PuzzleIcon;
  return <Icon className={cn("size-4 shrink-0", className)} aria-hidden />;
}

/** Where the facts came from, as a small chip. Shown everywhere a resource appears. */
export function ProvenanceBadge({ source, assignedVia }: { source: string; assignedVia?: string | null }) {
  const map = {
    manual: { icon: UserIcon, label: "Added by hand" },
    connector: { icon: RefreshCwIcon, label: "Synced" },
    ai: { icon: SparklesIcon, label: "Added by AI" },
  } as const;
  const item = map[source as keyof typeof map] ?? map.manual;
  const Icon = item.icon;
  return (
    <span className="chip xs" title={assignedVia ? `${item.label} · placed by ${assignedVia}` : item.label}>
      <Icon aria-hidden="true" />
      {item.label}
      {assignedVia === "rule" && " · rule"}
      {assignedVia === "ai" && " · AI-placed"}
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
