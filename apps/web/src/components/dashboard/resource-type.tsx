/**
 * Resource type icons and labels for dashboard widgets, plus link helpers.
 * Kept local to the dashboard so it doesn't depend on list-page components.
 */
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
  type LucideIcon,
} from "lucide-react";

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

export function typePlural(type: string, n: number) {
  const label = (TYPE_LABEL[type] ?? "resource").toLowerCase();
  if (n === 1) return label;
  return label === "repository" ? "repositories" : label === "other" ? "other" : `${label}s`;
}

export function TypeIcon({ type, className, size = 16 }: { type: string; className?: string; size?: number }) {
  const Icon = TYPE_ICON[type] ?? PuzzleIcon;
  return <Icon className={className} style={{ width: size, height: size }} aria-hidden="true" />;
}

/** Only http(s) URLs become links; anything else from a provider stays text. */
export function safeHref(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export function hostOf(url: string) {
  try {
    const u = new URL(url);
    return u.host + (u.pathname !== "/" ? u.pathname : "");
  } catch {
    return url;
  }
}
