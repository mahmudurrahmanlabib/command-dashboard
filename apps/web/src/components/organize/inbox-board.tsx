"use client";
/**
 * The interactive part of the Unassigned inbox: filter pills, one card per
 * connection with a selectable table, and the Assign dialog. Data arrives
 * pre-shaped from the server page; provider text is rendered as text.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { SearchIcon, ShieldAlertIcon, XIcon } from "lucide-react";
import { SectionHead } from "@/components/cmd/primitives";
import { ProviderLogo } from "@/components/cmd/provider-logo";
import { AssignDialog, type AssignTargetOption } from "@/components/organize/assign-dialog";
import { Facts, ResourceIcon, To, factsHeader, nameHeader } from "@/components/organize/bits";

export type BoardRow = {
  id: string;
  type: string;
  displayName: string;
  host: string | null;
  facts: { primary: string | null; secondary: string | null };
  appIcon: string | null;
  missing: boolean;
  flag: { field: string; text: string } | null;
  proposed: {
    via: "rule" | "direct";
    organizationId: string;
    org: string;
    productId: string | null;
    product: string | null;
    newProduct: boolean;
    reason: string | null;
    ruleName: string | null;
  } | null;
};

export type BoardGroup = { id: string; name: string; provider: string; sub: string; rows: BoardRow[] };

type Filter = { kind: "all" } | { kind: "provider"; provider: string } | { kind: "proposal" } | { kind: "left" };

const PROVIDER_LABEL: Record<string, string> = { cloudflare: "Cloudflare", docker: "Docker" };
const providerLabel = (p: string) => PROVIDER_LABEL[p] ?? p.charAt(0).toUpperCase() + p.slice(1);

export function InboxBoard({
  groups,
  total,
  assistant,
  hasProposal,
  targets,
  aside,
}: {
  groups: BoardGroup[];
  total: number;
  /** "Claude", … when the pending proposal came from an AI; null otherwise. */
  assistant: string | null;
  hasProposal: boolean;
  targets: AssignTargetOption[];
  aside: React.ReactNode;
}) {
  const [filter, setFilter] = useState<Filter>({ kind: "all" });
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<{ rows: BoardRow[] } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (searching) searchRef.current?.focus();
  }, [searching]);

  const all = useMemo(() => groups.flatMap((g) => g.rows.map((r) => ({ ...r, provider: g.provider }))), [groups]);
  const providers = useMemo(() => {
    const m = new Map<string, number>();
    for (const g of groups) m.set(g.provider, (m.get(g.provider) ?? 0) + g.rows.length);
    return [...m.entries()];
  }, [groups]);
  const inProposal = all.filter((r) => r.proposed).length;
  const left = all.length - inProposal;

  const q = query.trim().toLowerCase();
  const matches = (r: BoardRow, provider: string) => {
    if (filter.kind === "provider" && provider !== filter.provider) return false;
    if (filter.kind === "proposal" && !r.proposed) return false;
    if (filter.kind === "left" && r.proposed) return false;
    if (!q) return true;
    return [r.displayName, r.host, r.facts.primary, r.facts.secondary, r.proposed?.org, r.proposed?.product].some((v) => v?.toLowerCase().includes(q));
  };
  const visibleGroups = groups.map((g) => ({ ...g, rows: g.rows.filter((r) => matches(r, g.provider)) })).filter((g) => g.rows.length > 0);
  const shownCount = visibleGroups.reduce((s, g) => s + g.rows.length, 0);

  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const isFilter = (f: Filter) => JSON.stringify(f) === JSON.stringify(filter);
  const proposalHeader = hasProposal ? (assistant ? `${assistant}’s proposal` : "Proposal") : "Proposal";

  const dialogRows = dialog?.rows ?? [];
  const single = dialogRows.length === 1 ? dialogRows[0]! : null;
  const initial = single?.proposed ? { organizationId: single.proposed.organizationId, productId: single.proposed.newProduct ? null : single.proposed.productId } : null;
  const note =
    single?.proposed?.newProduct && single.proposed.product
      ? `${assistant ?? "The proposal"} suggests a new product “${single.proposed.product}”. It only exists once the proposal is approved, so pick an existing product or none.`
      : null;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2.5">
        <SectionHead count={q || filter.kind !== "all" ? `${shownCount}` : total}>Resources</SectionHead>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {searching ? (
            <label className="flex min-h-11 items-center gap-2 px-4" style={{ borderRadius: 999, border: "1px solid var(--line2)" }}>
              <SearchIcon className="i" style={{ color: "var(--faint)" }} aria-hidden="true" />
              <span className="sr-only">Filter resources by name or fact</span>
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setQuery("");
                    setSearching(false);
                  }
                }}
                placeholder="Name, account, project…"
                className="w-40 border-0 bg-transparent outline-none sm:w-52"
                style={{ font: "inherit", color: "var(--text)" }}
              />
              <button
                type="button"
                aria-label="Clear filter"
                className="grid place-items-center"
                style={{ color: "var(--faint)" }}
                onClick={() => {
                  setQuery("");
                  setSearching(false);
                }}
              >
                <XIcon style={{ width: 16, height: 16 }} aria-hidden="true" />
              </button>
            </label>
          ) : (
            <button className="cbtn" type="button" aria-label="Filter resources" onClick={() => setSearching(true)}>
              <SearchIcon className="i" aria-hidden="true" />
            </button>
          )}
          <button className="pill" type="button" aria-pressed={isFilter({ kind: "all" })} onClick={() => setFilter({ kind: "all" })}>All</button>
          {providers.map(([p, n]) => (
            <button key={p} className="pill" type="button" aria-pressed={isFilter({ kind: "provider", provider: p })} onClick={() => setFilter({ kind: "provider", provider: p })}>
              <ProviderLogo name={p} size={22} />
              {providerLabel(p)}
              <span className="cn">{n}</span>
            </button>
          ))}
          {hasProposal && (
            <>
              <button className="pill" type="button" aria-pressed={isFilter({ kind: "proposal" })} onClick={() => setFilter({ kind: "proposal" })}>
                In proposal<span className="cn">{inProposal}</span>
              </button>
              <button className="pill" type="button" aria-pressed={isFilter({ kind: "left" })} onClick={() => setFilter({ kind: "left" })}>
                Left for you<span className="cn">{left}</span>
              </button>
            </>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-start gap-5">
        <div className="flex min-w-0 flex-[999_1_640px] flex-col gap-[18px]">
          {visibleGroups.length === 0 && (
            <div className="card flex flex-col items-start gap-2 p-6" style={{ color: "var(--muted)" }}>
              <span>No resources match this filter.</span>
              <button
                type="button"
                className="pill sm"
                onClick={() => {
                  setFilter({ kind: "all" });
                  setQuery("");
                  setSearching(false);
                }}
              >
                Show all
              </button>
            </div>
          )}
          {visibleGroups.map((g) => (
            <ConnectionCard
              key={g.id}
              group={g}
              proposalHeader={proposalHeader}
              hasProposal={hasProposal}
              assistant={assistant}
              selected={selected}
              onToggle={toggle}
              onToggleAll={(ids, on) =>
                setSelected((prev) => {
                  const next = new Set(prev);
                  for (const id of ids) {
                    if (on) next.add(id);
                    else next.delete(id);
                  }
                  return next;
                })
              }
              onAssign={(rows) => setDialog({ rows })}
            />
          ))}
        </div>
        <aside aria-label="Organizing help" className="flex min-w-0 flex-[1_1_300px] flex-col gap-[18px]">
          {aside}
        </aside>
      </div>

      <AssignDialog
        open={!!dialog}
        onOpenChange={(o) => !o && setDialog(null)}
        resources={dialogRows.map((r) => ({ id: r.id, displayName: r.displayName }))}
        targets={targets}
        initial={initial}
        note={note}
        onDone={() => setSelected((prev) => {
          const next = new Set(prev);
          for (const r of dialogRows) next.delete(r.id);
          return next;
        })}
      />
    </>
  );
}

function ConnectionCard({
  group,
  proposalHeader,
  hasProposal,
  assistant,
  selected,
  onToggle,
  onToggleAll,
  onAssign,
}: {
  group: BoardGroup;
  proposalHeader: string;
  hasProposal: boolean;
  assistant: string | null;
  selected: Set<string>;
  onToggle: (id: string, on: boolean) => void;
  onToggleAll: (ids: string[], on: boolean) => void;
  onAssign: (rows: BoardRow[]) => void;
}) {
  const headingId = `g-${group.id}`;
  const ids = group.rows.map((r) => r.id);
  const picked = group.rows.filter((r) => selected.has(r.id));
  const allOn = picked.length === ids.length && ids.length > 0;
  const someOn = picked.length > 0 && !allOn;
  const allRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (allRef.current) allRef.current.indeterminate = someOn;
  }, [someOn]);
  const noun = group.provider === "cloudflare" ? "domains" : group.provider === "docker" ? "containers" : "resources";

  return (
    <section className="card overflow-hidden" aria-labelledby={headingId}>
      <div className="flex flex-wrap items-center gap-3 px-[18px] py-4" style={{ borderBottom: "1px solid var(--line)" }}>
        <ProviderLogo name={group.provider} size={40} />
        <div className="flex min-w-0 flex-col">
          <h3 id={headingId} className="disp m-0" style={{ fontSize: 18, fontWeight: 500 }}>{group.name}</h3>
          <span style={{ fontSize: 12.5, color: "var(--muted)" }}>{group.sub}</span>
        </div>
        <button className="pill sm ml-auto" type="button" disabled={!picked.length} onClick={() => onAssign(picked)}>
          {picked.length ? `Assign ${picked.length} selected…` : "Assign selected…"}
        </button>
      </div>
      <div className="relative overflow-x-auto">
        <table className="tbl" style={{ minWidth: 760 }}>
          <thead>
            <tr>
              <th style={{ width: 46, padding: "10px 4px 10px 16px" }}>
                <input ref={allRef} type="checkbox" aria-label={`Select all ${noun} in ${group.name}`} checked={allOn} onChange={(e) => onToggleAll(ids, e.target.checked)} />
              </th>
              <th style={{ padding: "10px 12px", width: "28%" }}>{nameHeader(group.provider)}</th>
              <th style={{ padding: "10px 12px", width: "22%" }}>{factsHeader(group.provider)}</th>
              <th style={{ padding: "10px 12px", width: "32%" }}>{proposalHeader}</th>
              <th style={{ width: 96, padding: "10px 16px 10px 12px" }}><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {group.rows.map((r) => (
              <Row key={r.id} row={r} hasProposal={hasProposal} assistant={assistant} checked={selected.has(r.id)} onToggle={onToggle} onAssign={() => onAssign([r])} />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Row({ row: r, hasProposal, assistant, checked, onToggle, onAssign }: { row: BoardRow; hasProposal: boolean; assistant: string | null; checked: boolean; onToggle: (id: string, on: boolean) => void; onAssign: () => void }) {
  const flagged = !!r.flag;
  const top = flagged ? { verticalAlign: "top" as const } : undefined;
  // Tighter than the design's 16px so five columns fit next to the help column at 1440.
  const cell = { padding: "12px" };
  return (
    <tr>
      <td style={{ ...cell, paddingLeft: 16, paddingRight: 4, ...top, ...(flagged ? { paddingTop: 18 } : {}) }}>
        <input type="checkbox" aria-label={`Select ${r.displayName}`} checked={checked} onChange={(e) => onToggle(r.id, e.target.checked)} />
      </td>
      <td style={{ ...cell, ...top }}>
        <span className="flex gap-2.5" style={{ alignItems: flagged ? "flex-start" : "center", maxWidth: flagged ? 360 : undefined }}>
          <ResourceIcon type={r.type} appIcon={r.appIcon} flagged={flagged} />
          <span className="flex min-w-0 flex-col" style={{ gap: flagged ? 8 : 0 }}>
            <span className="flex items-center gap-2" style={{ fontWeight: 500, whiteSpace: flagged ? "normal" : "nowrap", overflowWrap: "anywhere" }}>
              {r.displayName}
              {r.missing && <span className="chip xs warn">Missing</span>}
            </span>
            {r.host && !flagged && <span className="mono" style={{ color: "var(--faint)", whiteSpace: "nowrap" }}>{r.host}</span>}
            {r.flag && r.flag.field !== "name" && (
              <span className="flex flex-col gap-[3px] px-3 py-2.5" style={{ borderRadius: 12, background: "var(--card2)" }}>
                <span style={{ fontSize: 11, fontWeight: 600, color: "var(--faint)" }}>
                  Provider {r.flag.field.endsWith("description") ? "description" : `text (${r.flag.field})`} · shown as text
                </span>
                <span className="mono" style={{ color: "var(--muted)", fontSize: 12, overflowWrap: "anywhere" }}>{r.flag.text}</span>
              </span>
            )}
          </span>
        </span>
      </td>
      <td className="mono" style={{ ...cell, ...top, color: "var(--muted)", ...(flagged ? { paddingTop: 18 } : {}) }}>
        <Facts primary={r.facts.primary} secondary={r.facts.secondary} />
      </td>
      <td style={{ ...cell, ...top, ...(flagged ? { paddingTop: 16 } : {}) }}>
        <span className="flex flex-wrap items-center gap-1.5">
          {r.proposed ? (
            <>
              <To wrap org={r.proposed.org} product={r.proposed.product} />
              {r.proposed.via === "rule" ? (
                <span className="chip rule" title={r.proposed.ruleName ? `Rule: ${r.proposed.ruleName}` : undefined}>Rule</span>
              ) : (
                <span className="chip hot" title={r.proposed.reason ? `${assistant ?? "Reason"}: ${r.proposed.reason}` : undefined}>Direct</span>
              )}
              {r.proposed.newProduct && <span className="chip">New product</span>}
            </>
          ) : flagged ? null : (
            <span className="stay">{hasProposal ? `Left for you: not in ${assistant ? `${assistant}’s` : "the"} proposal` : "No proposal yet"}</span>
          )}
          {flagged && (
            <span className="chip bad" style={{ height: "auto", minHeight: 26, padding: "4px 10px", whiteSpace: "normal" }}>
              <ShieldAlertIcon aria-hidden="true" style={{ flex: "none" }} />
              Flagged: instructions in provider data
            </span>
          )}
        </span>
      </td>
      <td style={{ ...cell, paddingRight: 16, ...top }}>
        <button className="pill sm" type="button" onClick={onAssign} aria-label={`Assign ${r.displayName}`}>Assign</button>
      </td>
    </tr>
  );
}
