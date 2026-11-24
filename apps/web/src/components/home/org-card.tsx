import Link from "next/link";
import type { OrgHealth, OrgPending } from "@command/core";
import { Chip, NotchArrow, type Tone } from "@/components/cmd/primitives";
import { EntityLogo } from "@/components/logo";
import { PersonalMark } from "@/components/shell/personal-mark";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function uptimeTone(pct: number): Tone {
  if (pct >= 99.5) return "ok";
  if (pct >= 98) return "warn";
  return "bad";
}

/** What a pending proposal would bring: "1 domain waiting", "3 resources waiting". */
export function waitingLabel(pending: OrgPending | undefined) {
  if (!pending?.newResources) return null;
  const incoming = pending.resources.filter((r) => r.currentOrganizationId !== r.organizationId);
  const types = new Set(incoming.map((r) => r.type));
  const noun = types.size === 1 ? [...types][0]! : "resource";
  return `${plural(pending.newResources, noun, noun === "repository" ? "repositories" : `${noun}s`)} waiting`;
}

/** One organization (or your personal space) on Home: logo, counts, uptime and issue status, in a notched card. */
export function OrgCard({
  org,
  href,
  resources,
  products,
  health,
  pending,
}: {
  org: { id: string; name: string; logo: string | null; personal?: boolean };
  href: string;
  resources: number;
  products: number;
  health?: OrgHealth;
  pending?: OrgPending;
}) {
  const empty = resources === 0 && products === 0;
  const waiting = waitingLabel(pending);
  return (
    <Link href={href} className="nc flex flex-col gap-3.5 p-[18px]" style={{ minHeight: 176 }}>
      <NotchArrow />
      {org.personal && !org.logo ? <PersonalMark size={44} /> : <EntityLogo name={org.name} logo={org.logo} size={44} />}
      <span className="flex min-w-0 flex-col">
        <span className="disp truncate" style={{ fontSize: 20, fontWeight: 500 }}>{org.name}</span>
        <span style={{ fontSize: 12.5, color: "var(--faint)" }}>
          {empty ? "Nothing here yet" : `${plural(resources, "resource")} · ${products ? plural(products, "product") : "no products"}`}
        </span>
      </span>
      <span className="mt-auto flex flex-wrap gap-1.5">
        {!empty && health?.uptimePct != null && <Chip tone={uptimeTone(health.uptimePct)}>{health.uptimePct.toFixed(2)}% up</Chip>}
        {!empty && (health?.openIssues ? <Chip tone="bad">{plural(health.openIssues, "issue")}</Chip> : <Chip>No issues</Chip>)}
        {waiting && <Chip tone="hot">{waiting}</Chip>}
      </span>
    </Link>
  );
}
