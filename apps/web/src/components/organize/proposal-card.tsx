/**
 * The orange notched card for a change set waiting for review ("Claude
 * proposed 14 changes for these resources"), on Unassigned and Review.
 */
import Link from "next/link";
import { SparklesIcon } from "lucide-react";
import { NotchArrow } from "@/components/cmd/primitives";
import { ProviderLogo, providerIconSrc } from "@/components/cmd/provider-logo";
import { numberWord, plural } from "@/components/organize/bits";

export function AssistantAvatar({ assistant, size = 60 }: { assistant: string | null; size?: number }) {
  if (assistant && providerIconSrc(assistant)) return <ProviderLogo name={assistant} size={size} />;
  return (
    <span className="grid shrink-0 place-items-center rounded-full" style={{ width: size, height: size, background: "#FFFFFF", color: "#111113" }} aria-hidden="true">
      <SparklesIcon style={{ width: size * 0.45, height: size * 0.45 }} strokeWidth={1.6} />
    </span>
  );
}

/** "12 would be organized: 7 by three new rules, 5 one by one. 4 stay here for you." */
export function organizedSentence(p: { organized: number; byRules: number; direct: number; rules: number; left: number }) {
  if (!p.organized) return p.left ? `It doesn’t place any of these resources. ${p.left} stay here for you.` : "It doesn’t place any resources.";
  const rules = `${numberWord(p.rules)} new rule${p.rules === 1 ? "" : "s"}`;
  const how = p.byRules && p.direct ? `: ${p.byRules} by ${rules}, ${p.direct} one by one` : p.byRules ? ` by ${rules}` : " one by one";
  const left = p.left ? ` ${p.left} stay${p.left === 1 ? "s" : ""} here for you.` : " Nothing stays here.";
  return `${p.organized} would be organized${how}.${left}`;
}

export function ProposalCard({
  href,
  assistant,
  title,
  sentence,
  meta,
  more,
}: {
  href: string;
  assistant: string | null;
  /** Bold line, e.g. "Claude proposed 14 changes for these resources". */
  title: string;
  sentence: string;
  /** "Proposed 10:39 over MCP, acting as Demo Admin". */
  meta: string;
  more?: { count: number; href: string };
}) {
  return (
    <div className="nc hot flex flex-wrap items-center gap-[18px] py-[22px] pl-[22px] pr-[84px]">
      <NotchArrow href={href} label="Open the proposal" />
      <AssistantAvatar assistant={assistant} />
      <div className="flex min-w-0 flex-[1_1_380px] flex-col gap-1">
        <strong className="disp" style={{ fontSize: "clamp(21px, 5vw, 26px)", fontWeight: 600, lineHeight: 1.15 }}>{title}</strong>
        <span>{sentence}</span>
        <span style={{ fontSize: 12.5, opacity: 0.8 }}>
          {meta}
          {more && more.count > 0 && (
            <>
              {" · "}
              <Link href={more.href} className="underline underline-offset-2">{plural(more.count, "more proposal")} waiting</Link>
            </>
          )}
        </span>
      </div>
      <Link className="pill ink" href={href}>Review proposal</Link>
    </div>
  );
}

export function proposedMeta(p: { when: string; via: string; proposerName: string; assistant: string | null }) {
  return p.via === "mcp" ? `Proposed ${p.when} over MCP, acting as ${p.proposerName}` : `Proposed ${p.when} in Command by ${p.proposerName}`;
}

export function proposalTitle(p: { assistant: string | null; proposerName: string; changes: number }, tail = "") {
  return `${p.assistant ?? p.proposerName} proposed ${plural(p.changes, "change")}${tail}`;
}
