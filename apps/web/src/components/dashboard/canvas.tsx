"use client";
/**
 * The organization dashboard (design: "1 · Dashboard"). Viewing: outlined
 * section titles with a chevron to collapse each one (a one-line summary
 * stands in), widgets on a 12-column grid. Editing: the same sections on
 * react-grid-layout, where widgets can be dragged, resized, moved between
 * sections and removed, then saved with optimistic concurrency.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import ReactGridLayout, { useContainerWidth, verticalCompactor, type Layout as RglLayout } from "react-grid-layout";
import { CheckIcon, ChevronDownIcon, ListChecksIcon, MaximizeIcon, MinimizeIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { toast } from "sonner";
import type { Layout, LayoutInput, ResourceRow, Section, Widget, WidgetData } from "@command/core";
import { DEFAULT_KPIS, KPI_CHOICES } from "@command/core/widgets";
import { saveLayoutAction } from "@/app/actions";
import { Chip, PageBody, PageHeader, SectionHead } from "@/components/cmd/primitives";
import { ShareButton } from "@/components/dashboard/share-dialog";
import { HEALTH_TYPES, WidgetView, sectionCount, sectionSummary, type DashboardExtras } from "@/components/dashboard/widgets";
import { TYPE_LABEL } from "@/components/dashboard/resource-type";
import { RangePills } from "@/components/home/range-pills";
import { LogoButton } from "@/components/logo-editor";
import { useLayoutEditor } from "@/components/shell/customize";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

type WidgetDef = { type: string; title: string; description: string; needsResourceId: boolean; defaultSize: { w: number; h: number }; minSize: { w: number; h: number }; maxSize: { w: number; h: number } };
export type MetricOption = { key: string; label: string; unit: string; category: string; sensitive: boolean };

const REFRESH = [
  { value: 0, label: "Never" },
  { value: 30, label: "Every 30 seconds" },
  { value: 60, label: "Every minute" },
  { value: 300, label: "Every 5 minutes" },
  { value: 900, label: "Every 15 minutes" },
] as const;
const ACTIVITY_GROUPS = [
  ["money", "Payments"],
  ["customers", "Customers"],
  ["delivery", "Deployments and releases"],
  ["agents", "Agents"],
  ["communication", "Messages"],
  ["operations", "Alerts"],
] as const;
const CATEGORIES = [
  ["calendar", "Calendars"],
  ["business", "Business"],
  ["analytics", "Analytics"],
  ["ai", "AI"],
  ["infrastructure", "Infrastructure"],
  ["monitoring", "Monitoring"],
  ["development", "Development"],
  ["communication", "Communication"],
] as const;

type Props = {
  dashboard: { id: string; title: string; revision: number };
  org: { id: string; name: string; logo: string | null; canEditLogo: boolean };
  iconSearch: boolean;
  layout: Layout;
  /** Widgets the viewer switched off in Settings → Features: hidden when viewing, shown (and kept) when editing. */
  hiddenWidgetIds?: string[];
  data: WidgetData;
  canEdit: boolean;
  widgetDefs: WidgetDef[];
  orgResources: ResourceRow[];
  products: { id: string; name: string }[];
  /** Metrics the metric widgets can show. */
  metrics: MetricOption[];
  /** May make read-only share links (owners and admins), and include financial data in them. */
  share?: { canShare: boolean; canShareFinancial: boolean };
  extras: DashboardExtras;
  /** "you", a person's name, or null when nobody has saved it yet. */
  editedBy: string | null;
  /** Header stats, rendered on the server. */
  stats?: React.ReactNode;
  /** The pending-proposal banner, when a change set touches this organization. */
  banner?: React.ReactNode;
  /** Extra header controls shown outside edit mode (the organization page's settings, product switch). */
  actions?: React.ReactNode;
  /** Replaces the title line under the organization name. */
  subtitle?: React.ReactNode;
  /** Shown under the widgets, outside the grid. */
  footer?: React.ReactNode;
  /** Shown above everything else on the page, outside the grid (an organization's products). Hidden while editing. */
  top?: React.ReactNode;
  /** Tabs under the header (an organization's or product's page). */
  tabs?: React.ReactNode;
  /** Whose page this is, when not the organization's: a product's Overview shows the product. */
  entity?: { kind: "product"; id: string; name: string; logo: string | null; canEditLogo: boolean; href: string };
  range: { days: number; path: string };
};

const ROW = 52;
const GAP = 16;

let tempCounter = 0;
const tempId = (p: "sec" | "wid") => `tmp-${p}-${Date.now().toString(36)}${(tempCounter++).toString(36)}`;
const byPosition = (a: Widget, b: Widget) => a.position.y - b.position.y || a.position.x - b.position.x;

export function DashboardCanvas(props: Props) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Layout>(props.layout);
  const [title, setTitle] = useState(props.dashboard.title);
  const [adding, setAdding] = useState<string | null>(null); // section id
  const [saving, start] = useTransition();
  const { width, containerRef, mounted } = useContainerWidth();
  const [fullscreen, setFullscreen] = useState(false);
  const refreshSeconds = (editing ? draft.settings?.refreshSeconds : props.layout.settings?.refreshSeconds) ?? 0;

  // An open dashboard refreshes itself at its chosen interval (never while editing or hidden).
  useEffect(() => {
    if (editing || !refreshSeconds) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, refreshSeconds * 1000);
    return () => clearInterval(t);
  }, [editing, refreshSeconds, router]);

  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  const toggleFullscreen = () => {
    const el = document.getElementById(`dash-${props.dashboard.id}`);
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.().catch(() => toast.error("This browser doesn't allow full screen here"));
  };
  const viewLayout = useMemo(() => {
    const hidden = new Set(props.hiddenWidgetIds ?? []);
    if (!hidden.size) return props.layout;
    const widgets = props.layout.widgets.filter((w) => !hidden.has(w.id));
    // A section whose every widget is switched off goes too; one that was already empty stays.
    const sections = props.layout.sections.filter((s) => !props.layout.widgets.some((w) => w.sectionId === s.id) || widgets.some((w) => w.sectionId === s.id));
    return { ...props.layout, sections, widgets };
  }, [props.layout, props.hiddenWidgetIds]);
  const layout = editing ? draft : viewLayout;
  const defs = useMemo(() => new Map(props.widgetDefs.map((d) => [d.type, d])), [props.widgetDefs]);

  // Widgets added during editing render with whatever data the page already has.
  const data: WidgetData = useMemo(() => {
    const resources = { ...props.data.resources };
    for (const r of props.orgResources) resources[r.id] ??= r;
    return { ...props.data, resources };
  }, [props.data, props.orgResources]);

  const narrow = mounted && width < 640;

  // Collapsed sections are a per-viewer preference, kept in this browser.
  const storageKey = `command:dashboard:${props.dashboard.id}:collapsed`;
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  useEffect(() => {
    try {
      setCollapsed(JSON.parse(localStorage.getItem(storageKey) ?? "{}") as Record<string, boolean>);
    } catch {
      /* storage unavailable: everything stays expanded */
    }
  }, [storageKey]);
  const toggleSection = (id: string) =>
    setCollapsed((c) => {
      const next = { ...c, [id]: !c[id] };
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });

  const updateSectionPositions = (sectionId: string, rgl: RglLayout) => {
    setDraft((d) => ({
      ...d,
      widgets: d.widgets.map((w) => {
        if (w.sectionId !== sectionId) return w;
        const item = rgl.find((i) => i.i === w.id);
        return item ? { ...w, position: { x: item.x, y: item.y, w: item.w, h: item.h } } : w;
      }),
    }));
  };

  const startEditing = () => {
    setDraft(props.layout);
    setTitle(props.dashboard.title);
    setEditing(true);
  };
  // "Edit layout" lives in the top bar's Edit menu, not on the page.
  useLayoutEditor(startEditing, props.canEdit && !editing);
  const cancel = () => {
    setDraft(props.layout);
    setTitle(props.dashboard.title);
    setEditing(false);
  };

  const save = () =>
    start(async () => {
      const input: LayoutInput = {
        schemaVersion: 1,
        ...(draft.settings?.refreshSeconds ? { settings: { refreshSeconds: draft.settings.refreshSeconds } } : {}),
        // Temporary ids are dropped so the server assigns real ones.
        sections: draft.sections.map((s) => ({ ...(s.id.startsWith("tmp-") ? {} : { id: s.id }), title: s.title })),
        widgets: draft.widgets.map((w) => {
          const section = draft.sections.find((s) => s.id === w.sectionId)!;
          return {
            ...(w.id.startsWith("tmp-") ? {} : { id: w.id }),
            section: section.id.startsWith("tmp-") ? section.title : section.id,
            type: w.type,
            ...(w.title ? { title: w.title } : {}),
            ...(w.resourceId ? { resourceId: w.resourceId } : {}),
            config: w.config,
            position: w.position,
          };
        }),
      };
      const res = await saveLayoutAction(props.dashboard.id, props.dashboard.revision, input, title);
      if (!res.ok) return void toast.error(res.error, { action: { label: "Reload", onClick: () => router.refresh() } });
      toast.success("Layout saved");
      setEditing(false);
      router.refresh();
    });

  const sections = layout.sections;
  const subtitle = [
    props.dashboard.title !== props.org.name ? props.dashboard.title : null,
    `${sections.length} section${sections.length === 1 ? "" : "s"}`,
    props.editedBy ? `edited by ${props.editedBy}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div ref={containerRef} id={`dash-${props.dashboard.id}`} className="dash-root min-w-0">
      <PageHeader stats={props.stats}>
        <LogoButton
          target={{ kind: props.entity?.kind ?? "organization", id: props.entity?.id ?? props.org.id }}
          name={props.entity?.name ?? props.org.name}
          logo={props.entity ? props.entity.logo : props.org.logo}
          canEdit={props.entity ? props.entity.canEditLogo : props.org.canEditLogo}
          iconSearch={props.iconSearch}
          size={60}
        />
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="disp m-0 truncate" style={{ fontSize: 28, fontWeight: 600, lineHeight: 1.1 }}>
            <Link href={props.entity?.href ?? `/o/${props.org.id}`} className="hover:underline">{props.entity?.name ?? props.org.name}</Link>
          </h1>
          {editing ? (
            <label className="flex items-center gap-2 text-[13px]" style={{ color: "var(--muted)" }}>
              <span className="sr-only">Dashboard title</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} className="inp" style={{ height: 34, borderRadius: 10, maxWidth: 260 }} />
            </label>
          ) : (
            <span className="truncate text-[13px]" style={{ color: "var(--muted)" }}>{props.subtitle ?? subtitle}</span>
          )}
        </div>
        {props.canEdit && editing && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-[13px]" style={{ color: "var(--muted)" }}>
              Refresh
              <select
                className="inp"
                style={{ height: 38, width: "auto", borderRadius: 999 }}
                value={draft.settings?.refreshSeconds ?? 0}
                onChange={(e) => setDraft((d) => ({ ...d, settings: { refreshSeconds: Number(e.target.value) as 0 | 30 | 60 | 300 | 900 } }))}
              >
                {REFRESH.map((r) => (
                  <option key={r.value} value={r.value}>{r.label}</option>
                ))}
              </select>
            </label>
            <button type="button" className="pill" onClick={cancel} disabled={saving}><XIcon aria-hidden="true" />Cancel</button>
            <button type="button" className="pill solid" onClick={save} disabled={saving}><CheckIcon aria-hidden="true" />{saving ? "Saving…" : "Save layout"}</button>
          </div>
        )}
        {!editing && (
          <div className="flex flex-wrap items-center gap-2">
            {props.actions}
            {refreshSeconds > 0 && <Chip size="xs">Refreshes {REFRESH.find((r) => r.value === refreshSeconds)?.label.toLowerCase()}</Chip>}
            {props.share?.canShare && !fullscreen && <ShareButton dashboardId={props.dashboard.id} canShareFinancial={props.share.canShareFinancial} />}
            <button type="button" className="cbtn" style={{ width: 38, height: 38 }} onClick={toggleFullscreen} aria-label={fullscreen ? "Leave full screen" : "Full screen"} title={fullscreen ? "Leave full screen" : "Full screen"}>
              {fullscreen ? <MinimizeIcon className="i" aria-hidden="true" /> : <MaximizeIcon className="i" aria-hidden="true" />}
            </button>
          </div>
        )}
      </PageHeader>

      <PageBody>
        {!editing && props.top}
        {props.tabs}
        {props.banner}

        {sections.length === 0 && !editing && (
          <div className="card p-10 text-center">
            <p className="disp m-0 text-xl" style={{ fontWeight: 500 }}>{props.layout.sections.length ? "Everything here is switched off" : "This dashboard is empty"}</p>
            <p className="m-0 mt-1" style={{ color: "var(--muted)" }}>
              {props.layout.sections.length ? <>Turn parts back on in <Link className="lnk" href="/settings#features">Settings → Features</Link>.</> : props.canEdit ? "Choose Edit in the top bar, then Edit layout, to add sections and widgets. Or ask your AI to design it." : "Nobody has added anything here yet."}
            </p>
          </div>
        )}

        {sections.map((section) => {
          const widgets = layout.widgets.filter((w) => w.sectionId === section.id).sort(byPosition);
          const isClosed = !editing && collapsed[section.id];
          const hasRange = widgets.some((w) => ["uptime", "issues", "metric", "metric-chart", "business-kpis", "ai-usage"].includes(w.type));
          return (
            <section key={section.id} className="flex flex-col gap-4" aria-labelledby={`h-${section.id}`}>
              <div className="flex flex-wrap items-center gap-2.5">
                {editing ? (
                  <>
                    <input
                      id={`h-${section.id}`}
                      value={section.title}
                      aria-label="Section title"
                      onChange={(e) => setDraft((d) => ({ ...d, sections: d.sections.map((s) => (s.id === section.id ? { ...s, title: e.target.value } : s)) }))}
                      className="shead bg-transparent outline-none focus:border-[var(--orange-line)]"
                      style={{ color: "var(--text)", width: Math.max(140, section.title.length * 11 + 48) }}
                    />
                    <div className="ml-auto flex gap-2">
                      <button type="button" className="pill sm" onClick={() => setAdding(section.id)}><PlusIcon aria-hidden="true" />Widget</button>
                      <button
                        type="button"
                        className="cbtn"
                        style={{ width: 38, height: 38 }}
                        aria-label={`Remove section ${section.title}`}
                        onClick={() => setDraft((d) => ({ ...d, sections: d.sections.filter((s) => s.id !== section.id), widgets: d.widgets.filter((w) => w.sectionId !== section.id) }))}
                      >
                        <Trash2Icon className="i" aria-hidden="true" />
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <SectionHead id={`h-${section.id}`} count={sectionCount(widgets)}>{section.title}</SectionHead>
                    <button
                      type="button"
                      className="cbtn"
                      style={{ width: 38, height: 38 }}
                      onClick={() => toggleSection(section.id)}
                      aria-expanded={!isClosed}
                      aria-controls={`body-${section.id}`}
                      aria-label={`${isClosed ? "Expand" : "Collapse"} ${section.title}`}
                    >
                      <ChevronDownIcon className="i" aria-hidden="true" style={{ transform: isClosed ? "rotate(-90deg)" : "none", transition: "transform .2s" }} />
                    </button>
                    {hasRange && !isClosed && <RangePills days={props.range.days} path={props.range.path} className="ml-auto" />}
                  </>
                )}
              </div>

              <div id={`body-${section.id}`}>
                {isClosed ? (
                  <div className="flex flex-wrap gap-2">
                    {sectionSummary(widgets, data, props.extras).map((c) => <Chip key={c.label} tone={c.tone}>{c.label}</Chip>)}
                  </div>
                ) : editing && mounted && !narrow ? (
                  <ReactGridLayout
                    width={width - 28}
                    layout={widgets.map((w) => {
                      const def = defs.get(w.type);
                      return { i: w.id, ...w.position, minW: def?.minSize.w, minH: def?.minSize.h, maxW: def?.maxSize.w, maxH: def?.maxSize.h };
                    })}
                    gridConfig={{ cols: 12, rowHeight: ROW, margin: [GAP, GAP], containerPadding: [0, 0] }}
                    dragConfig={{ enabled: true, cancel: ".no-drag" }}
                    resizeConfig={{ enabled: true }}
                    compactor={verticalCompactor}
                    onLayoutChange={(l) => updateSectionPositions(section.id, l)}
                  >
                    {widgets.map((w) => (
                      <div key={w.id}>
                        <EditableWidget widget={w} data={data} extras={props.extras} sections={sections} setDraft={setDraft} />
                      </div>
                    ))}
                  </ReactGridLayout>
                ) : editing ? (
                  <div className="flex flex-col gap-4">
                    {widgets.map((w) => <EditableWidget key={w.id} widget={w} data={data} extras={props.extras} sections={sections} setDraft={setDraft} />)}
                  </div>
                ) : (
                  <div className="dgrid">
                    {widgets.map((w) => (
                      <div
                        key={w.id}
                        className="dcell"
                        style={{ "--gc": `${w.position.x + 1} / span ${w.position.w}`, "--gr": `${w.position.y + 1} / span ${w.position.h}` } as React.CSSProperties}
                      >
                        <WidgetView widget={w} data={data} extras={props.extras} />
                      </div>
                    ))}
                  </div>
                )}
                {editing && widgets.length === 0 && (
                  <p className="m-0 p-6 text-center text-[13px]" style={{ borderRadius: 18, border: "1.5px dashed var(--line2)", color: "var(--muted)" }}>
                    Empty section. Add a widget.
                  </p>
                )}
              </div>
            </section>
          );
        })}

        {editing && (
          <button
            type="button"
            className="pill self-start"
            onClick={() => setDraft((d) => ({ ...d, sections: [...d.sections, { id: tempId("sec"), title: `Section ${d.sections.length + 1}` }] }))}
          >
            <PlusIcon aria-hidden="true" />Add section
          </button>
        )}
        {props.footer}
      </PageBody>

      <AddWidgetDialog
        open={adding !== null}
        onClose={() => setAdding(null)}
        defs={props.widgetDefs}
        resources={props.orgResources}
        products={props.products}
        metrics={props.metrics}
        onAdd={(w) => {
          const def = defs.get(w.type)!;
          const sectionWidgets = draft.widgets.filter((x) => x.sectionId === adding);
          const bottom = Math.max(0, ...sectionWidgets.map((x) => x.position.y + x.position.h));
          setDraft((d) => ({ ...d, widgets: [...d.widgets, { ...w, id: tempId("wid"), sectionId: adding!, position: { x: 0, y: bottom, ...def.defaultSize } }] }));
          setAdding(null);
        }}
      />
    </div>
  );
}

function EditableWidget({
  widget,
  data,
  extras,
  sections,
  setDraft,
}: {
  widget: Widget;
  data: WidgetData;
  extras: DashboardExtras;
  sections: Section[];
  setDraft: React.Dispatch<React.SetStateAction<Layout>>;
}) {
  return (
    <div className="dedit group/widget relative h-full cursor-move overflow-hidden">
      <div className="pointer-events-none h-full [&_a]:pointer-events-none">
        <WidgetView widget={widget} data={data} extras={extras} editing />
      </div>
      <div className="no-drag absolute left-3 top-3 flex items-center gap-1.5 rounded-full p-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover/widget:opacity-100" style={{ background: "var(--card)", boxShadow: "var(--shadow-pop)" }}>
        {sections.length > 1 && (
          // Keyboard-accessible alternative to drag-and-drop across sections (WCAG 2.2, 2.5.7).
          <select
            aria-label="Move to section"
            value={widget.sectionId}
            onChange={(e) => setDraft((d) => ({ ...d, widgets: d.widgets.map((w) => (w.id === widget.id ? { ...w, sectionId: e.target.value, position: { ...w.position, x: 0, y: 1000 } } : w)) }))}
            className="h-8 rounded-full px-2 text-xs"
            style={{ background: "var(--card2)", color: "var(--text)", border: "1px solid var(--line2)" }}
          >
            {sections.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
          </select>
        )}
        {widget.type === "business-kpis" && <KpiChooser widget={widget} setDraft={setDraft} />}
        <button
          type="button"
          aria-label="Remove widget"
          className="cbtn"
          style={{ width: 32, height: 32, color: "var(--red-tx)" }}
          onClick={() => setDraft((d) => ({ ...d, widgets: d.widgets.filter((w) => w.id !== widget.id) }))}
        >
          <Trash2Icon className="i" style={{ width: 15, height: 15 }} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/** Pick which numbers a KPI widget shows, right on the widget while editing. */
function KpiChooser({ widget, setDraft }: { widget: Widget; setDraft: React.Dispatch<React.SetStateAction<Layout>> }) {
  const [open, setOpen] = useState(false);
  const current = ((widget.config as { kpis?: string[] }).kpis ?? DEFAULT_KPIS) as string[];
  const toggle = (key: string, on: boolean) => {
    const order = KPI_CHOICES.map((c) => c.key as string);
    const next = on ? [...current, key].sort((a, b) => order.indexOf(a) - order.indexOf(b)) : current.filter((k) => k !== key);
    if (!next.length) return;
    setDraft((d) => ({ ...d, widgets: d.widgets.map((w) => (w.id === widget.id ? { ...w, config: { ...w.config, kpis: next } } : w)) }));
  };
  return (
    <>
      <button type="button" className="cbtn" style={{ width: 32, height: 32 }} aria-label="Choose numbers" title="Choose numbers" onClick={() => setOpen((o) => !o)}>
        <ListChecksIcon className="i" style={{ width: 15, height: 15 }} aria-hidden="true" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Numbers to show{widget.title ? ` in ${widget.title}` : ""}</DialogTitle>
          </DialogHeader>
          <fieldset className="grid max-h-[60vh] gap-1.5 overflow-auto sm:grid-cols-2">
            <legend className="sr-only">Numbers to show</legend>
            {KPI_CHOICES.map((c) => (
              <label key={c.key} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={current.includes(c.key)} disabled={current.includes(c.key) ? current.length === 1 : current.length >= 16} onChange={(e) => toggle(c.key, e.target.checked)} style={{ accentColor: "var(--orange)" }} />
                {c.label}
                {c.financial && <span style={{ color: "var(--faint)", fontSize: 12 }}>financial</span>}
              </label>
            ))}
          </fieldset>
          <DialogFooter>
            <button type="button" className="pill solid" onClick={() => setOpen(false)}>Done</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function AddWidgetDialog({
  open,
  onClose,
  defs,
  resources,
  products,
  metrics,
  onAdd,
}: {
  open: boolean;
  onClose: () => void;
  defs: WidgetDef[];
  resources: ResourceRow[];
  products: { id: string; name: string }[];
  metrics: MetricOption[];
  onAdd: (w: Omit<Widget, "id" | "sectionId" | "position">) => void;
}) {
  const [type, setType] = useState("app-link");
  const [resourceId, setResourceId] = useState<string>("");
  const [productId, setProductId] = useState<string>("");
  const [resourceType, setResourceType] = useState<string>("any");
  const [text, setText] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [metric, setMetric] = useState(metrics[0]?.key ?? "revenue");
  const [chartMetrics, setChartMetrics] = useState<string[]>(["revenue"]);
  const [kpiKeys, setKpiKeys] = useState<string[]>(DEFAULT_KPIS);
  const [days, setDays] = useState(30);
  const [contentDays, setContentDays] = useState(7);
  const [agendaDays, setAgendaDays] = useState(7);
  const [groups, setGroups] = useState<string[]>([]);
  const [category, setCategory] = useState("");
  const def = defs.find((d) => d.type === type);
  const product = productId ? { productId } : {};

  const build = (): Omit<Widget, "id" | "sectionId" | "position"> | null => {
    switch (type) {
      case "app-link":
        return resourceId ? { type, resourceId, config: {} } : null;
      case "link-group":
        return selected.length ? { type, config: { resourceIds: selected } } : null;
      case "resource-list":
        return { type, config: { ...(productId ? { productId } : {}), ...(resourceType !== "any" ? { resourceType } : {}), limit: 10 } };
      case "product-summary":
        return productId ? { type, config: { productId } } : null;
      case "hosts":
        return { type, config: productId ? { productId } : {} };
      case "markdown":
        return { type, config: { text } };
      case "metric":
        return metric ? { type, config: { metric, days, ...product } } : null;
      case "metric-chart":
        return chartMetrics.length ? { type, config: { metrics: chartMetrics, days, ...product } } : null;
      case "business-kpis":
        return kpiKeys.length ? { type, config: { days, kpis: kpiKeys, ...product } } : null;
      case "activity-feed":
        return { type, config: { limit: 10, ...(groups.length ? { groups } : {}), ...product } };
      case "calendar-agenda":
        return { type, config: { days: agendaDays, ...product } };
      case "content-schedule":
        return { type, config: { days: contentDays } };
      case "meeting-stats":
        return { type, config: { ...product } };
      case "ai-usage":
        return { type, config: { days } };
      case "ai-providers":
        return { type, config: {} };
      case "integration-health":
        return { type, config: category ? { category } : {} };
      default:
        return { type, config: HEALTH_TYPES.has(type) && productId ? { productId } : {} };
    }
  };
  const widget = build();

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="gap-5 border bg-[var(--card)] ring-0 sm:max-w-[540px]" style={{ borderRadius: 26, padding: 26, borderColor: "var(--line2)" }}>
        <DialogHeader><DialogTitle className="disp" style={{ fontSize: 22, fontWeight: 500 }}>Add a widget</DialogTitle></DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-2">
            <Label>Type</Label>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{defs.map((d) => <SelectItem key={d.type} value={d.type}>{d.title}</SelectItem>)}</SelectContent>
            </Select>
            {def && <p className="m-0 text-xs" style={{ color: "var(--faint)" }}>{def.description}</p>}
          </div>
          {type === "app-link" && (
            <div className="grid gap-2">
              <Label>Resource</Label>
              <Select value={resourceId} onValueChange={setResourceId}>
                <SelectTrigger className="w-full"><SelectValue placeholder="Choose…" /></SelectTrigger>
                <SelectContent>{resources.map((r) => <SelectItem key={r.id} value={r.id}>{r.displayName} · {TYPE_LABEL[r.type]}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          {type === "link-group" && (
            <fieldset className="grid max-h-56 gap-1 overflow-auto p-2" style={{ borderRadius: 14, border: "1px solid var(--line2)" }}>
              <legend className="px-1 text-sm font-medium">Resources</legend>
              {resources.map((r) => (
                <label key={r.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={selected.includes(r.id)} onChange={(e) => setSelected((s) => (e.target.checked ? [...s, r.id] : s.filter((x) => x !== r.id)))} style={{ accentColor: "var(--orange)" }} />
                  {r.displayName}
                </label>
              ))}
            </fieldset>
          )}
          {type === "metric" && (
            <div className="grid gap-2">
              <Label>Metric</Label>
              <Select value={metric} onValueChange={setMetric}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{metrics.map((m) => <SelectItem key={m.key} value={m.key}>{m.label}{m.sensitive ? " (financial)" : ""}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          {type === "metric-chart" && (
            <fieldset className="grid max-h-56 gap-1 overflow-auto p-2" style={{ borderRadius: 14, border: "1px solid var(--line2)" }}>
              <legend className="px-1 text-sm font-medium">Metrics (up to 4, same unit)</legend>
              {metrics.map((m) => (
                <label key={m.key} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={chartMetrics.includes(m.key)} disabled={!chartMetrics.includes(m.key) && chartMetrics.length >= 4} onChange={(e) => setChartMetrics((s) => (e.target.checked ? [...s, m.key] : s.filter((x) => x !== m.key)))} style={{ accentColor: "var(--orange)" }} />
                  {m.label}
                </label>
              ))}
            </fieldset>
          )}
          {type === "business-kpis" && (
            <fieldset className="grid max-h-[260px] gap-1 overflow-auto p-2" style={{ borderRadius: 14, border: "1px solid var(--line2)" }}>
              <legend className="px-1 text-sm font-medium">Numbers to show</legend>
              {KPI_CHOICES.map((c) => (
                <label key={c.key} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={kpiKeys.includes(c.key)} disabled={!kpiKeys.includes(c.key) && kpiKeys.length >= 16} onChange={(e) => setKpiKeys((s) => (e.target.checked ? KPI_CHOICES.map((x) => x.key as string).filter((k) => k === c.key || s.includes(k)) : s.filter((x) => x !== c.key)))} style={{ accentColor: "var(--orange)" }} />
                  {c.label}
                  {c.financial && <span style={{ color: "var(--faint)", fontSize: 12 }}>financial</span>}
                </label>
              ))}
            </fieldset>
          )}
          {(type === "metric" || type === "metric-chart" || type === "business-kpis" || type === "ai-usage") && (
            <div className="grid gap-2">
              <Label>Period</Label>
              <Select value={String(days)} onValueChange={(v) => setDays(Number(v))}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{[7, 30, 90].map((d) => <SelectItem key={d} value={String(d)}>{d} days</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          {type === "calendar-agenda" && (
            <div className="grid gap-2">
              <Label>Days ahead</Label>
              <Select value={String(agendaDays)} onValueChange={(v) => setAgendaDays(Number(v))}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{[1, 3, 7, 14].map((d) => <SelectItem key={d} value={String(d)}>{d === 1 ? "Today" : `${d} days`}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          {type === "content-schedule" && (
            <div className="grid gap-2">
              <Label>Days ahead</Label>
              <Select value={String(contentDays)} onValueChange={(v) => setContentDays(Number(v))}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{[1, 7, 14, 31].map((d) => <SelectItem key={d} value={String(d)}>{d === 1 ? "Today" : `${d} days`}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          {type === "activity-feed" && (
            <fieldset className="grid gap-1 p-2" style={{ borderRadius: 14, border: "1px solid var(--line2)" }}>
              <legend className="px-1 text-sm font-medium">Kinds (none = all)</legend>
              {ACTIVITY_GROUPS.map(([g, label]) => (
                <label key={g} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={groups.includes(g)} onChange={(e) => setGroups((s) => (e.target.checked ? [...s, g] : s.filter((x) => x !== g)))} style={{ accentColor: "var(--orange)" }} />
                  {label}
                </label>
              ))}
            </fieldset>
          )}
          {type === "integration-health" && (
            <div className="grid gap-2">
              <Label>Category</Label>
              <Select value={category || "all"} onValueChange={(v) => setCategory(v === "all" ? "" : v)}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All integrations</SelectItem>
                  {CATEGORIES.map(([c, label]) => <SelectItem key={c} value={c}>{label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          {(type === "resource-list" || type === "hosts" || type === "product-summary" || HEALTH_TYPES.has(type) || ["metric", "metric-chart", "business-kpis", "activity-feed", "calendar-agenda", "meeting-stats"].includes(type)) && (
            <div className="grid gap-2">
              <Label>Product</Label>
              <Select value={productId || "all"} onValueChange={(v) => setProductId(v === "all" ? "" : v)}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {type !== "product-summary" && <SelectItem value="all">All products</SelectItem>}
                  {products.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          {type === "resource-list" && (
            <div className="grid gap-2">
              <Label>Resource type</Label>
              <Select value={resourceType} onValueChange={setResourceType}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="any">Any type</SelectItem>
                  {Object.entries(TYPE_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          {type === "markdown" && <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} placeholder="Notes for your team" aria-label="Text" />}
        </div>
        <DialogFooter className={cn("gap-2")}>
          <button type="button" className="pill" onClick={onClose}>Cancel</button>
          <button type="button" className="pill solid" disabled={!widget} onClick={() => widget && onAdd(widget)}>Add widget</button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
