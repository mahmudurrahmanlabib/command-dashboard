import Link from "next/link";
import { XIcon } from "lucide-react";

/** "Only weDevs ✕": the filter a list is under, and the way back to everything. */
export function OrgFilterChip({ org, clearHref }: { org: { name: string; personal?: boolean }; clearHref: string }) {
  return (
    <Link href={clearHref} className="pill sm self-start" title="Remove the organization filter">
      Only {org.personal ? "Personal" : org.name} <XIcon aria-hidden="true" />
      <span className="sr-only">: show every organization</span>
    </Link>
  );
}
