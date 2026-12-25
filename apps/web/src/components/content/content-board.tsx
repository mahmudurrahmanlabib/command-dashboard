"use client";
/**
 * The content calendar: a month of posts, two weeks as a list, each person's
 * tasks, and ideas with no day yet. Opening an item shows everything needed to
 * make and publish it, one text per platform, and its earlier versions.
 */
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { ArchiveIcon, CheckIcon, ChevronLeftIcon, ChevronRightIcon, CopyIcon, HistoryIcon, PlusIcon, UploadIcon } from "lucide-react";
import { toast } from "sonner";
import type { ContentSummary, ContentUpdate, ContentVersionView, ContentView, PostStatus } from "@command/core";
import { addDays, addMonths, daysInMonth, startOfMonth, startOfWeek } from "@command/core/tz";
import { createContentAction, importContentAction, readContentAction, restoreContentAction, updateContentAction } from "@/app/content-actions";
import { Chip, ago, type Tone } from "@/components/cmd/primitives";
import { Actions, Field, Frame } from "@/components/forms/org-forms";
import { Dialog } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

export type ContentTab = "month" | "list" | "tasks" | "ideas";
type Org = { id: string; name: string; personal: boolean; canWrite: boolean };
type Facets = { brands: string[]; assignees: string[]; platforms: string[] };

const STAGE: Record<string, string> = { todo: "To write", making: "To make", editing: "Editing", ready: "Ready", done: "Done" };
const TASK_STAGE: Record<string, string> = { todo: "To do", making: "Doing", editing: "Checking", ready: "Ready", done: "Done" };
const POST_STATUS: Record<PostStatus, string> = { todo: "To do", scheduled: "Scheduled", posted: "Posted", skipped: "Skipped", parked: "Parked" };
const STATUS_TONE: Record<PostStatus, Tone> = { todo: "default", scheduled: "conn", posted: "ok", skipped: "default", parked: "default" };
const TYPE: Record<string, string> = { post: "Post", task: "Task", idea: "Idea" };
const BRIEF: [string, string][] = [
  ["first", "First line"], ["alt", "Second version of the first line"], ["points", "Points"], ["shot", "First picture"], ["steps", "Steps"],
  ["question", "Question to end on"], ["needs", "What it needs"], ["angle", "Angle"], ["why", "Why"], ["series", "Series"], ["notes", "Notes"], ["by", "Seen from"], ["link", "Link"],
];
const LONG = new Set(["points", "steps", "needs", "angle", "why", "notes"]);

const fmt = (day: string, o: Intl.DateTimeFormatOptions) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { ...o, timeZone: "UTC" });
const live = (c: ContentSummary) => c.posts.filter((p) => p.status !== "parked" && p.status !== "skipped");
const firstAt = (c: ContentSummary) => live(c).map((p) => p.time).filter((t): t is string => !!t).sort()[0] ?? "";
const isDone = (c: ContentSummary) => c.stage === "done" || (live(c).length > 0 && live(c).every((p) => p.status === "posted"));

export function ContentBoard(props: {
  tab: ContentTab; date: string; today: string; items: ContentSummary[]; truncated: boolean; empty: boolean; facets: Facets; colors: Record<string, string>; orgs: Org[]; openId?: string;
}) {
  const { tab, date, today, facets } = props;
  const router = useRouter();
  const [brand, setBrand] = useState("");
  const [platform, setPlatform] = useState("");
  const [who, setWho] = useState("");
  const [org, setOrg] = useState("");
  const [q, setQ] = useState("");
  const [showDone, setShowDone] = useState(false);
  const [withTasks, setWithTasks] = useState(tab === "list");
  const [open, setOpen] = useState<string | null>(props.openId ?? null);
  const [creating, setCreating] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [pending, start] = useTransition();
  const writable = props.orgs.filter((o) => o.canWrite);
  const color = (c: ContentSummary) => (c.brand && props.colors[c.brand]) || "var(--faint)";

  const items = useMemo(
    () =>
      props.items
        .filter((c) => (tab !== "month" || withTasks || c.type !== "task") && (!brand || c.brand === brand) && (!org || c.organizationId === org) && (!who || c.assignee === who || c.posts.some((p) => p.who === who)) && (!platform || live(c).some((p) => p.platform === platform)) && (!q || c.title.toLowerCase().includes(q.toLowerCase())))
        .sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "") || Number(a.type === "task") - Number(b.type === "task") || firstAt(a).localeCompare(firstAt(b))),
    [props.items, tab, withTasks, brand, platform, who, org, q],
  );
  const go = (next: { tab?: ContentTab; date?: string }) => router.push(`/content?tab=${next.tab ?? tab}&date=${next.date ?? date}`, { scroll: false });
  const close = () => {
    setOpen(null);
    if (props.openId) router.replace(`/content?tab=${tab}&date=${date}`, { scroll: false });
  };
  const change = (input: ContentUpdate, done?: string) =>
    start(async () => {
      const res = await updateContentAction(input);
      if (!res.ok) toast.error(res.error);
      else if (done) toast.success(done);
      router.refresh();
    });
  const step = (dir: 1 | -1) => go({ date: tab === "month" ? addMonths(startOfMonth(date), dir) : addDays(date, 14 * dir) });
  const select = (label: string, value: string, set: (v: string) => void, options: [string, string][]) =>
    options.length > 0 && (
      <select aria-label={label} className="inp" style={{ height: 38, width: "auto", maxWidth: 190 }} value={value} onChange={(e) => set(e.target.value)}>
        <option value="">{label}</option>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    );
  const same = (list: string[]): [string, string][] => list.map((v) => [v, v]);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <nav aria-label="View" className="flex flex-wrap gap-1.5">
          {(["month", "list", "tasks", "ideas"] as const).map((t) => (
            <button key={t} type="button" className="pill sm" aria-pressed={t === tab} onClick={() => go({ tab: t })}>{t[0]!.toUpperCase() + t.slice(1)}</button>
          ))}
        </nav>
        {(tab === "month" || tab === "list") && (
          <>
            <button type="button" className="pill sm" onClick={() => go({ date: today })}>Today</button>
            <button type="button" className="cbtn" style={{ width: 36, height: 36 }} aria-label="Earlier" onClick={() => step(-1)}><ChevronLeftIcon className="i" aria-hidden="true" /></button>
            <button type="button" className="cbtn" style={{ width: 36, height: 36 }} aria-label="Later" onClick={() => step(1)}><ChevronRightIcon className="i" aria-hidden="true" /></button>
            <h2 className="disp m-0" style={{ fontSize: 20, fontWeight: 500 }}>
              {tab === "month" ? fmt(date, { month: "long", year: "numeric" }) : `${fmt(date, { day: "numeric", month: "short" })} – ${fmt(addDays(date, 13), { day: "numeric", month: "short", year: "numeric" })}`}
            </h2>
          </>
        )}
        {writable.length > 0 && (
          <span className="ml-auto flex flex-wrap gap-2">
            <button type="button" className="pill" onClick={() => setImporting(true)}><UploadIcon aria-hidden="true" />Import</button>
            <button type="button" className="pill solid" onClick={() => setCreating(tab === "ideas" ? "" : date < today ? today : date)}><PlusIcon aria-hidden="true" />New</button>
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input type="search" aria-label="Search titles" className="inp" style={{ height: 38, width: 190 }} placeholder="Search titles" value={q} onChange={(e) => setQ(e.target.value)} />
        {select("Every brand", brand, setBrand, same(facets.brands))}
        {tab !== "tasks" && tab !== "ideas" && select("Every platform", platform, setPlatform, same(facets.platforms))}
        {select("Everyone", who, setWho, same(facets.assignees))}
        {new Set(props.items.map((i) => i.organizationId)).size > 1 && select("Every organization", org, setOrg, props.orgs.map((o) => [o.id, o.name]))}
        {tab === "month" && (
          <label className="flex cursor-pointer items-center gap-2 text-[13px]"><input type="checkbox" checked={withTasks} onChange={(e) => setWithTasks(e.target.checked)} className="size-4 accent-[var(--orange)]" />Show tasks</label>
        )}
        {tab === "tasks" && (
          <label className="flex cursor-pointer items-center gap-2 text-[13px]"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} className="size-4 accent-[var(--orange)]" />Show done</label>
        )}
      </div>
      {props.truncated && <p className="m-0 text-[13px]" style={{ color: "var(--amber-tx)" }}>Showing the first {props.items.length} only.</p>}

      {props.empty ? (
        <div className="card p-10 text-center">
          <p className="disp m-0 text-xl" style={{ fontWeight: 500 }}>Nothing here yet</p>
          <p className="m-0 mt-1" style={{ color: "var(--muted)" }}>{writable.length ? "Add a post, import a content file, or ask your AI to plan something." : "Posts, tasks and ideas appear here once someone adds them."}</p>
        </div>
      ) : tab === "month" ? (
        <Month date={date} today={today} items={items} color={color} onOpen={setOpen} onNew={writable.length ? setCreating : undefined} onMove={(c, day) => change({ id: c.id, baseRevision: c.revision, date: day }, `Moved to ${fmt(day, { day: "numeric", month: "long" })}`)} />
      ) : tab === "tasks" ? (
        <Tasks items={items.filter((c) => showDone || c.stage !== "done")} today={today} pending={pending} onOpen={setOpen} onDone={(c) => change({ id: c.id, baseRevision: c.revision, stage: c.stage === "done" ? "todo" : "done" })} />
      ) : (
        <List items={items} today={today} color={color} onOpen={setOpen} />
      )}

      {open && <ItemDialog id={open} facets={facets} onClose={close} />}
      {creating !== null && <CreateDialog date={creating} type={tab === "tasks" ? "task" : tab === "ideas" ? "idea" : "post"} orgs={writable} facets={facets} onClose={() => setCreating(null)} onCreated={(id) => { setCreating(null); setOpen(id); }} />}
      {importing && <ImportDialog orgs={writable} onClose={() => setImporting(false)} />}
    </div>
  );
}

function groupBy(items: ContentSummary[], key: (c: ContentSummary) => string): [string, ContentSummary[]][] {
  const out = new Map<string, ContentSummary[]>();
  for (const c of items) out.set(key(c), [...(out.get(key(c)) ?? []), c]);
  return [...out];
}

/* Views ------------------------------------------------------------------------------- */

function Month({ date, today, items, color, onOpen, onNew, onMove }: { date: string; today: string; items: ContentSummary[]; color: (c: ContentSummary) => string; onOpen: (id: string) => void; onNew?: (day: string) => void; onMove: (c: ContentSummary, day: string) => void }) {
  const [over, setOver] = useState<string | null>(null);
  const [all, setAll] = useState<string | null>(null);
  const first = startOfMonth(date);
  const month = first.slice(0, 7);
  const last = `${month}-${String(daysInMonth(Number(first.slice(0, 4)), Number(first.slice(5, 7)))).padStart(2, "0")}`;
  const cells: string[] = [];
  for (let d = startOfWeek(first); d <= last || cells.length % 7; d = addDays(d, 1)) cells.push(d);
  return (
    <div className="card overflow-x-auto">
      <div className="min-w-[760px]">
        <div className="grid grid-cols-7 border-b text-center text-[12px]" style={{ borderColor: "var(--line)", color: "var(--faint)" }}>
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <span key={d} className="py-2">{d}</span>)}
        </div>
        <div className="grid grid-cols-7">
          {cells.map((d) => {
            const list = items.filter((c) => c.date === d);
            const shown = all === d ? list : list.slice(0, 5);
            return (
              <div
                key={d}
                className="group flex min-h-[128px] min-w-0 flex-col gap-1 border-b border-l p-1.5"
                style={{ borderColor: "var(--line)", opacity: d.slice(0, 7) === month ? 1 : 0.45, background: over === d ? "var(--card2)" : undefined }}
                onDragOver={(e) => { e.preventDefault(); setOver(d); }}
                onDragLeave={() => setOver(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setOver(null);
                  const c = items.find((x) => x.id === e.dataTransfer.getData("text/plain"));
                  if (c?.canEdit && c.date !== d) onMove(c, d);
                }}
              >
                <span className="flex items-center justify-between">
                  <span className="rounded-full px-1.5 text-[12.5px] font-medium" style={{ background: d === today ? "var(--orange)" : undefined, color: d === today ? "var(--orange-ink)" : "var(--text)" }}>{Number(d.slice(8))}</span>
                  {onNew && (
                    <button type="button" className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100" aria-label={`Add on ${fmt(d, { day: "numeric", month: "long" })}`} onClick={() => onNew(d)}>
                      <PlusIcon className="i" style={{ width: 14, height: 14 }} aria-hidden="true" />
                    </button>
                  )}
                </span>
                {shown.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    draggable={c.canEdit}
                    onDragStart={(e) => e.dataTransfer.setData("text/plain", c.id)}
                    onClick={() => onOpen(c.id)}
                    title={[c.title, c.brand, c.assignee].filter(Boolean).join(" · ")}
                    className="flex min-w-0 items-center gap-1.5 rounded-[6px] px-1.5 py-0.5 text-left text-[11.5px] hover:brightness-110"
                    style={{ background: `color-mix(in srgb, ${color(c)} 16%, var(--card))`, borderLeft: `3px solid ${color(c)}`, opacity: isDone(c) ? 0.6 : 1 }}
                  >
                    {isDone(c) && <CheckIcon className="shrink-0" style={{ width: 11, height: 11, color: "var(--green-tx)" }} aria-label="Done" />}
                    <span className="truncate" style={{ textDecoration: c.type === "task" && isDone(c) ? "line-through" : undefined }}>{c.type === "task" ? `${c.assignee ?? "Task"}: ${c.title}` : c.title}</span>
                  </button>
                ))}
                {list.length > shown.length && <button type="button" onClick={() => setAll(d)} className="px-1 text-left text-[11px]" style={{ color: "var(--faint)" }}>+{list.length - shown.length} more</button>}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function List({ items, today, color, onOpen }: { items: ContentSummary[]; today: string; color: (c: ContentSummary) => string; onOpen: (id: string) => void }) {
  if (!items.length) return <p className="card m-0 p-8 text-center" style={{ color: "var(--muted)" }}>Nothing matches.</p>;
  const groups = groupBy(items, (c) => c.date ?? "");
  return (
    <div className="flex flex-col gap-4">
      {groups.map(([day, list]) => (
        <section key={day} className="card flex flex-col gap-2 p-4" aria-label={day || "No day yet"}>
          <h3 className="disp m-0" style={{ fontSize: 17, fontWeight: 500, color: day === today ? "var(--orange-tx)" : undefined }}>{day === today ? "Today · " : ""}{day ? fmt(day, { weekday: "long", day: "numeric", month: "long" }) : "No day yet"}</h3>
          {list.map((c) => (
            <button key={c.id} type="button" onClick={() => onOpen(c.id)} className="flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-[12px] px-3 py-2 text-left hover:bg-[var(--card2)]" style={{ borderLeft: `3px solid ${color(c)}` }}>
              {c.type !== "idea" && <span className="w-[44px] shrink-0 tabular-nums text-[12.5px]" style={{ color: "var(--muted)" }}>{firstAt(c)}</span>}
              <span className="min-w-[200px] flex-1 font-medium">{c.title}</span>
              {c.brand && <Chip size="xs">{c.brand}</Chip>}
              {c.assignee && <Chip size="xs">{c.assignee}</Chip>}
              {live(c).length > 0 && <span className="text-[12px]" style={{ color: "var(--faint)" }}>{live(c).filter((p) => p.status === "posted").length} of {live(c).length} posted</span>}
              {c.type !== "idea" && <Chip size="xs" tone={isDone(c) ? "ok" : "default"}>{isDone(c) ? "Done" : (c.type === "post" ? STAGE : TASK_STAGE)[c.stage]}</Chip>}
            </button>
          ))}
        </section>
      ))}
    </div>
  );
}

function Tasks({ items, today, pending, onOpen, onDone }: { items: ContentSummary[]; today: string; pending: boolean; onOpen: (id: string) => void; onDone: (c: ContentSummary) => void }) {
  if (!items.length) return <p className="card m-0 p-8 text-center" style={{ color: "var(--muted)" }}>No tasks left.</p>;
  const groups = groupBy(items, (c) => c.assignee ?? "Anyone").sort(([a], [b]) => a.localeCompare(b));
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2 xl:grid-cols-3">
      {groups.map(([name, list]) => (
        <section key={name} className="card flex min-w-0 flex-col gap-1 p-4" aria-label={name}>
          <h3 className="disp m-0 mb-1" style={{ fontSize: 17, fontWeight: 500 }}>{name} <span style={{ color: "var(--faint)" }}>{list.length}</span></h3>
          {list.map((c) => (
            <div key={c.id} className="flex min-w-0 items-start gap-2.5 rounded-[10px] p-1.5 hover:bg-[var(--card2)]">
              <input type="checkbox" className="mt-1 size-4 shrink-0 accent-[var(--orange)]" aria-label={`Done: ${c.title}`} checked={c.stage === "done"} disabled={!c.canEdit || pending} onChange={() => onDone(c)} />
              <button type="button" onClick={() => onOpen(c.id)} className="flex min-w-0 flex-1 flex-col text-left">
                <span className="line-clamp-3 text-[13.5px]" style={{ textDecoration: c.stage === "done" ? "line-through" : undefined }}>{c.title}</span>
                {c.date && <span className="text-[12px]" style={{ color: c.date < today && c.stage !== "done" ? "var(--red-tx)" : "var(--faint)" }}>{fmt(c.date, { weekday: "short", day: "numeric", month: "short" })}{c.brand ? ` · ${c.brand}` : ""}</span>}
              </button>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

/* One item ------------------------------------------------------------------------------- */

const area = { height: "auto", padding: "10px 14px" } as const;

function ItemDialog({ id, facets, onClose }: { id: string; facets: Facets; onClose: () => void }) {
  const router = useRouter();
  const [data, setData] = useState<{ item: ContentView; versions: ContentVersionView[] } | null>(null);
  const [draft, setDraft] = useState<ContentView | null>(null);
  const [showParked, setShowParked] = useState(false);
  const [history, setHistory] = useState(false);
  const [pending, start] = useTransition();
  const load = useCallback(async () => {
    const res = await readContentAction(id);
    if (!res.ok) {
      toast.error(res.error);
      return onClose();
    }
    setData(res.data);
    setDraft(res.data.item);
    // onClose changes on every render of the page; only the item matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  useEffect(() => void load(), [load]);

  if (!data || !draft) return <Dialog open onOpenChange={(o) => !o && onClose()}><Frame title="Opening…" description="Loading this item"><span /></Frame></Dialog>;
  const saved = data.item;
  const ro = !saved.canEdit;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const set = (p: Partial<ContentView>) => setDraft((d) => d && { ...d, ...p });
  const setPost = (i: number, p: Partial<ContentView["posts"][number]>) => setDraft((d) => d && { ...d, posts: d.posts.map((x, n) => (n === i ? { ...x, ...p } : x)) });
  const leave = () => {
    if (!dirty || window.confirm("Close without saving your changes?")) onClose();
  };
  const after = async (res: { ok: true } | { ok: false; error: string }, message: string) => {
    if (!res.ok) return void toast.error(res.error);
    await load();
    toast.success(message);
    router.refresh();
  };
  /** Only what differs from the saved item, so nobody else's change is written over. */
  const diff = (): ContentUpdate => {
    const out: ContentUpdate = { id, baseRevision: saved.revision };
    for (const k of ["type", "title", "brand", "format", "date", "stage", "assignee"] as const) if (draft[k] !== saved[k]) Object.assign(out, { [k]: draft[k] || null });
    const brief = Object.fromEntries(BRIEF.map(([k]) => [k, draft.brief[k] ?? ""] as const).filter(([k, v]) => v !== (saved.brief[k] ?? "")));
    if (Object.keys(brief).length) out.brief = brief;
    const posts = draft.posts.flatMap((p): NonNullable<ContentUpdate["posts"]> => {
      const before = saved.posts.find((x) => x.id === p.id);
      if (!before) return [{ platform: p.platform, time: p.time || null, text: p.text, status: p.status }];
      const changed = Object.fromEntries((["platform", "time", "text", "status"] as const).filter((k) => p[k] !== before[k]).map((k) => [k, k === "time" ? p.time || null : p[k]]));
      return Object.keys(changed).length ? [{ id: p.id, ...changed }] : [];
    });
    if (posts.length) out.posts = posts;
    return out;
  };
  const parked = draft.posts.filter((p) => p.status === "parked").length;
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Copied");
    } catch {
      toast.error("Your browser didn't allow copying");
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && leave()}>
      <Frame title={saved.title} description={[TYPE[saved.type], saved.date ? fmt(saved.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : "No day yet"].join(" · ")}>
        <form className="flex min-w-0 flex-col gap-4" onSubmit={(e) => { e.preventDefault(); start(async () => after(await updateContentAction(diff()), "Saved")); }}>
          <fieldset disabled={ro || pending} className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
            <Field id="c-title" label="Title"><input id="c-title" className="inp" required maxLength={300} value={draft.title} onChange={(e) => set({ title: e.target.value })} /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field id="c-date" label="Day"><input id="c-date" type="date" className="inp" value={draft.date ?? ""} onChange={(e) => set({ date: e.target.value || null })} /></Field>
              <Field id="c-stage" label="Stage"><select id="c-stage" className="inp" value={draft.stage} onChange={(e) => set({ stage: e.target.value as ContentView["stage"] })}>{Object.entries(STAGE).map(([v, l]) => <option key={v} value={v}>{draft.type === "post" ? l : TASK_STAGE[v]}</option>)}</select></Field>
              <Field id="c-brand" label="Brand"><input id="c-brand" className="inp" list="c-brands" maxLength={80} value={draft.brand ?? ""} onChange={(e) => set({ brand: e.target.value || null })} /></Field>
              <Field id="c-who" label="Who does it"><input id="c-who" className="inp" list="c-people" maxLength={80} value={draft.assignee ?? ""} onChange={(e) => set({ assignee: e.target.value || null })} /></Field>
              <Field id="c-type" label="Type"><select id="c-type" className="inp" value={draft.type} onChange={(e) => set({ type: e.target.value as ContentView["type"] })}>{Object.entries(TYPE).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
              <Field id="c-format" label="Format"><input id="c-format" className="inp" maxLength={80} placeholder="e.g. carousel" value={draft.format ?? ""} onChange={(e) => set({ format: e.target.value || null })} /></Field>
            </div>
            <Suggest facets={facets} />
            {BRIEF.filter(([k]) => saved.brief[k] || k === "notes" || (k === "first" && draft.type === "post")).map(([k, label]) => (
              <Field key={k} id={`c-${k}`} label={label}>
                {LONG.has(k) ? (
                  <textarea id={`c-${k}`} className="inp" style={area} rows={Math.min(10, Math.max(2, (draft.brief[k] ?? "").split("\n").length + 1))} value={draft.brief[k] ?? ""} onChange={(e) => set({ brief: { ...draft.brief, [k]: e.target.value } })} />
                ) : (
                  <input id={`c-${k}`} className="inp" value={draft.brief[k] ?? ""} onChange={(e) => set({ brief: { ...draft.brief, [k]: e.target.value } })} />
                )}
              </Field>
            ))}
            {/^https?:\/\//i.test(saved.brief.link ?? "") && <a className="lnk self-start text-[13px]" href={saved.brief.link} target="_blank" rel="noreferrer noopener">Open the link</a>}
          </fieldset>

          {(draft.type === "post" || draft.posts.length > 0) && (
            <section className="flex min-w-0 flex-col gap-3" aria-label="Platforms">
              <span className="lbl">Platforms</span>
              {draft.posts.map((p, i) =>
                p.status === "parked" && !showParked ? null : (
                  <div key={p.id} className="flex min-w-0 flex-col gap-2 rounded-2xl border p-3" style={{ borderColor: "var(--line2)" }}>
                    <div className="flex flex-wrap items-center gap-2">
                      {saved.posts.some((x) => x.id === p.id) ? (
                        <strong className="min-w-0 truncate">{p.platform}</strong>
                      ) : (
                        <input aria-label="Platform" className="inp" style={{ height: 36, width: 150 }} list="c-platforms" required maxLength={80} placeholder="Platform" value={p.platform} onChange={(e) => setPost(i, { platform: e.target.value })} />
                      )}
                      {p.who && <Chip size="xs">{p.who}</Chip>}
                      <Chip size="xs" tone={STATUS_TONE[p.status]}>{POST_STATUS[p.status]}</Chip>
                      <span className="ml-auto flex items-center gap-2">
                        <input aria-label={`Time on ${p.platform}`} type="time" className="inp" style={{ height: 36, width: 120 }} disabled={ro || pending} value={p.time ?? ""} onChange={(e) => setPost(i, { time: e.target.value || null })} />
                        <select aria-label={`Status on ${p.platform}`} className="inp" style={{ height: 36, width: 120 }} disabled={ro || pending} value={p.status} onChange={(e) => setPost(i, { status: e.target.value as PostStatus })}>{Object.entries(POST_STATUS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                        <button type="button" className="cbtn" style={{ width: 36, height: 36 }} aria-label={`Copy the ${p.platform} text`} disabled={!p.text} onClick={() => copy(p.text)}><CopyIcon className="i" style={{ width: 15, height: 15 }} aria-hidden="true" /></button>
                      </span>
                    </div>
                    {p.media && <span className="text-[12.5px]" style={{ color: "var(--muted)" }}>{p.media}</span>}
                    <textarea aria-label={`Text for ${p.platform}`} className="inp" style={area} disabled={ro || pending} rows={Math.min(8, Math.max(2, p.text.split("\n").length))} value={p.text} onChange={(e) => setPost(i, { text: e.target.value })} />
                    {p.note && <span className="text-[12.5px]" style={{ color: "var(--amber-tx)" }}>{p.note}</span>}
                    {p.link && /^https?:\/\//i.test(p.link) && <a className="lnk truncate text-[12.5px]" href={p.link} target="_blank" rel="noreferrer noopener">{p.link}</a>}
                  </div>
                ),
              )}
              <span className="flex flex-wrap gap-2">
                {!ro && <button type="button" className="pill sm" onClick={() => set({ posts: [...draft.posts, { id: `new-${draft.posts.length}`, platform: "", time: null, status: "todo", who: null, text: "", media: null, note: null, link: null }] })}><PlusIcon aria-hidden="true" />Add a platform</button>}
                {parked > 0 && <button type="button" className="pill sm" onClick={() => setShowParked((s) => !s)}>{showParked ? "Hide" : "Show"} {parked} parked</button>}
              </span>
            </section>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {data.versions.length > 0 && <button type="button" className="pill sm" aria-expanded={history} onClick={() => setHistory((h) => !h)}><HistoryIcon aria-hidden="true" />{data.versions.length} earlier version{data.versions.length === 1 ? "" : "s"}</button>}
            {!ro && <button type="button" className="pill sm" disabled={pending} onClick={() => start(async () => { const res = await updateContentAction({ id, baseRevision: saved.revision, archived: !saved.archived }); if (!res.ok) return void toast.error(res.error); toast.success(saved.archived ? "Back on the calendar" : "Archived"); router.refresh(); onClose(); })}><ArchiveIcon aria-hidden="true" />{saved.archived ? "Bring back" : "Archive"}</button>}
            {!ro && <button type="submit" className="pill solid ml-auto" disabled={pending || !dirty}>{pending ? "Saving…" : "Save"}</button>}
          </div>
          {history && (
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
              {data.versions.map((v) => (
                <li key={v.revision} className="flex min-w-0 items-center gap-2 text-[13px]">
                  <span className="min-w-0 flex-1 truncate">{v.title}<span style={{ color: "var(--faint)" }}> · until {v.via === "mcp" ? "an AI client, acting for " : ""}{v.replacedBy ?? "someone"} changed it {ago(v.replacedAt)}</span></span>
                  {!ro && <button type="button" className="pill sm" disabled={pending} onClick={() => start(async () => after(await restoreContentAction(id, v.revision), "Restored"))}>Restore</button>}
                </li>
              ))}
            </ul>
          )}
        </form>
      </Frame>
    </Dialog>
  );
}

function Suggest({ facets }: { facets: Facets }) {
  return (
    <>
      <datalist id="c-brands">{facets.brands.map((v) => <option key={v} value={v} />)}</datalist>
      <datalist id="c-people">{facets.assignees.map((v) => <option key={v} value={v} />)}</datalist>
      <datalist id="c-platforms">{facets.platforms.map((v) => <option key={v} value={v} />)}</datalist>
    </>
  );
}

function OrgField({ orgs }: { orgs: Org[] }) {
  const shared = orgs.find((o) => !o.personal) ?? orgs[0];
  return (
    <Field id="n-org" label="Organization">
      <select id="n-org" name="org" className="inp" required defaultValue={shared?.id}>
        {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}{o.personal ? " (only you can see it)" : ""}</option>)}
      </select>
    </Field>
  );
}

function CreateDialog({ date, type, orgs, facets, onClose, onCreated }: { date: string; type: ContentView["type"]; orgs: Org[]; facets: Facets; onClose: () => void; onCreated: (id: string) => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <Frame title="New on the content calendar" description="A post to publish, a task for someone, or an idea to keep.">
        <form
          className="flex flex-col gap-4"
          action={(fd) =>
            start(async () => {
              const s = (k: string) => String(fd.get(k) ?? "").trim();
              const res = await createContentAction({ organizationId: s("org"), type: s("type") as ContentView["type"], title: s("title"), date: s("date") || null, brand: s("brand") || null, assignee: s("who") || null });
              if (!res.ok) return void toast.error(res.error);
              router.refresh();
              onCreated(res.data.id);
            })
          }
        >
          <Field id="n-title" label="Title"><input id="n-title" name="title" className="inp" required maxLength={300} autoFocus /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="n-type" label="Type"><select id="n-type" name="type" className="inp" defaultValue={type}>{Object.entries(TYPE).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
            <Field id="n-date" label="Day (optional)"><input id="n-date" name="date" type="date" className="inp" defaultValue={date} /></Field>
            <Field id="n-brand" label="Brand"><input id="n-brand" name="brand" className="inp" list="c-brands" maxLength={80} /></Field>
            <Field id="n-who" label="Who does it"><input id="n-who" name="who" className="inp" list="c-people" maxLength={80} /></Field>
          </div>
          <Suggest facets={facets} />
          <OrgField orgs={orgs} />
          <Actions pending={pending} label="Add" busy="Adding…" />
        </form>
      </Frame>
    </Dialog>
  );
}

function ImportDialog({ orgs, onClose }: { orgs: Org[]; onClose: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <Frame title="Import content" description="Add posts, tasks and ideas from a content file (JSON). Importing the same file again adds only what's new.">
        <form
          className={cn("flex flex-col gap-4")}
          action={(fd) =>
            start(async () => {
              const file = fd.get("file");
              if (!(file instanceof File) || !file.size) return void toast.error("Choose a file");
              const res = await importContentAction(String(fd.get("org")), await file.text());
              if (!res.ok) return void toast.error(res.error);
              toast.success(`${res.data.added} added${res.data.skipped ? `, ${res.data.skipped} were already here` : ""}`);
              router.refresh();
              onClose();
            })
          }
        >
          <Field id="i-file" label="File"><input id="i-file" name="file" type="file" accept=".json,application/json" className="inp" style={{ paddingTop: 10 }} required /></Field>
          <OrgField orgs={orgs} />
          <p className="m-0 text-[13px]" style={{ color: "var(--muted)" }}>Everyone in the organization can see what you import. Its owners, admins and editors can change it.</p>
          <Actions pending={pending} label="Import" busy="Importing…" />
        </form>
      </Frame>
    </Dialog>
  );
}
