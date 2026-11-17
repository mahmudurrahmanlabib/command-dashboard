import Link from "next/link";
import type { OrgPending } from "@command/core";
import { NotchArrow } from "@/components/cmd/primitives";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import { typePlural } from "@/components/dashboard/resource-type";

const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
const word = (n: number) => WORDS[n] ?? String(n);

/** The Command mark, for proposals made in Command itself rather than by an AI client. */
function CommandMark() {
  return (
    <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
      <rect width="30" height="30" rx="9" fill="#111113" />
      <rect x="8" y="8" width="6" height="6" rx="1.6" fill="#fff" />
      <rect x="16" y="8" width="6" height="6" rx="1.6" fill="#fff" />
      <rect x="8" y="16" width="6" height="6" rx="1.6" fill="#fff" />
      <rect x="16" y="16" width="6" height="6" rx="3" fill="#FF9A3D" />
    </svg>
  );
}

/**
 * The orange notched banner on an organization's dashboard while a pending
 * change set touches it. Nothing changes until someone approves it.
 */
export function PendingBanner({ pending, orgName, productIds }: { pending: OrgPending; orgName: string; productIds: Set<string> }) {
  const p = pending.proposals[0];
  if (!p) return null;
  const who = p.clientName ?? "You";
  // Describe the proposal the banner names; the others are counted at the end.
  const mine = pending.resources.filter((r) => r.changeSetId === p.id);
  const joining = mine.filter((r) => r.currentOrganizationId !== r.organizationId).length;
  const toProducts = mine.filter((r) => r.productId && productIds.has(r.productId) && r.currentProductId !== r.productId);
  const types = new Set(toProducts.map((r) => r.type));
  const noun = types.size === 1 ? typePlural([...types][0]!, toProducts.length) : toProducts.length === 1 ? "resource" : "resources";
  const detail = toProducts.length
    ? `${word(toProducts.length)} ${toProducts.length === 1 ? "adds a" : "add"} ${noun} to the products below, outlined in orange.`
    : joining
      ? `${word(joining)} ${joining === 1 ? "resource joins" : "resources join"} ${orgName}.`
      : p.rules
        ? `It adds ${p.rules === 1 ? "a rule" : `${word(p.rules).toLowerCase()} rules`} for ${orgName}.`
        : p.products
          ? `It creates ${p.products === 1 ? "a product" : `${word(p.products).toLowerCase()} products`} in ${orgName}.`
          : p.dashboards
            ? `It changes a dashboard in ${orgName}.`
            : `It changes ${orgName}.`;
  const more = pending.proposals.length - 1;
  return (
    <div className="nc hot flex flex-wrap items-center gap-4" style={{ padding: "18px 84px 18px 18px" }} role="status">
      <NotchArrow href={p.reviewPath} label="Open the proposal" />
      <span className="grid flex-none place-items-center rounded-full bg-white" style={{ width: 52, height: 52 }}>
        {p.clientName ? <ProviderLogo name={p.clientName} size={44} label={p.clientName} className="!bg-transparent" /> : <CommandMark />}
      </span>
      <div className="flex min-w-0 flex-col gap-0.5" style={{ flex: "1 1 360px" }}>
        <strong className="disp" style={{ fontSize: 22, fontWeight: 600 }}>
          {who} proposed {p.changes} change{p.changes === 1 ? "" : "s"}
        </strong>
        <span>
          {detail} Nothing changes until you approve.{more > 0 ? ` ${more} more proposal${more === 1 ? "" : "s"} also touch${more === 1 ? "es" : ""} ${orgName}.` : ""}
        </span>
      </div>
      <Link className="pill ink" href={p.reviewPath}>Review proposal</Link>
    </div>
  );
}
