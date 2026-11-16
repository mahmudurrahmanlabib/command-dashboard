"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import ReactGridLayout, { useContainerWidth, verticalCompactor, type Layout as RglLayout } from "react-grid-layout";
import Link from "next/link";
import { CheckIcon, ChevronDownIcon, PencilIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { toast } from "sonner";
import type { Layout, LayoutInput, ResourceRow, Section, Widget, WidgetData } from "@command/core";
import { saveLayoutAction } from "@/app/actions";
import { WidgetBody, sectionSummary, widgetTitle } from "@/components/dashboard/widgets";
import { LogoButton } from "@/components/logo-editor";
import { TYPE_LABEL } from "@/components/resource-bits";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

const HEALTH_TYPES = new Set(["uptime", "issues", "domain-expiry", "hosting"]);

type WidgetDef = { type: string; title: string; description: string; needsResourceId: boolean; defaultSize: { w: number; h: number }; minSize: { w: number; h: number }; maxSize: { w: number; h: number } };

type Props = {
  dashboard: { id: string; title: string; revision: number };
  org: { id: string; name: string; logo: string | null; canEditLogo: boolean };
  iconSearch: boolean;
  layout: Layout;
  data: WidgetData;
  canEdit: boolean;
  widgetDefs: WidgetDef[];
  orgResources: ResourceRow[];
  products: { id: string; name: string }[];
};

let tempCounter = 0;
const tempId = (p: "sec" | "wid") => `tmp-${p}-${Date.now().toString(36)}${(tempCounter++).toString(36)}`;

export function DashboardCanvas(props: Props) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Layout>(props.layout);
  const [title, setTitle] = useState(props.dashboard.title);
  const [adding, setAdding] = useState<string | null>(null); // section id
  const [saving, start] = useTransition();
  const { width, containerRef, mounted } = useContainerWidth();
  const layout = editing ? draft : props.layout;
  const defs = useMemo(() => new Map(props.widgetDefs.map((d) => [d.type, d])), [props.widgetDefs]);

  // Widgets added during editing render with whatever data the page already has.
  const data: WidgetData = useMemo(() => {
    const resources = { ...props.data.resources };
    for (const r of props.orgResources) resources[r.id] ??= r;
    return { ...props.data, resources };
  }, [props.data, props.orgResources]);

  const singleColumn = mounted && width < 640;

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

  const save = () =>
    start(async () => {
      const input: LayoutInput = {
        schemaVersion: 1,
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
      toast.success("Dashboard saved");
      setEditing(false);
      router.refresh();
    });

  const sections = layout.sections;

  return (
    <div className="grid gap-6" ref={containerRef}>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-4">
          <LogoButton target={{ kind: "organization", id: props.org.id }} name={props.org.name} logo={props.org.logo} canEdit={props.org.canEditLogo} iconSearch={props.iconSearch} size={52} />
          <div className="grid min-w-0 gap-0.5">
            <h1 className="truncate text-2xl font-semibold tracking-tight">
              <Link href={`/o/${props.org.id}`} className="hover:underline">{props.org.name}</Link>
            </h1>
            {editing ? (
              <Input value={title} onChange={(e) => setTitle(e.target.value)} className="h-8 max-w-xs text-sm" aria-label="Dashboard title" />
            ) : (
              <p className="truncate text-sm text-muted-foreground">{props.dashboard.title} · {sections.length} section{sections.length === 1 ? "" : "s"}</p>
            )}
          </div>
        </div>
        {props.canEdit && (
          <div className="flex gap-2">
            {editing ? (
              <>
                <Button variant="ghost" onClick={() => { setDraft(props.layout); setTitle(props.dashboard.title); setEditing(false); }} disabled={saving}><XIcon /> Cancel</Button>
                <Button onClick={save} disabled={saving}><CheckIcon /> {saving ? "Saving…" : "Save"}</Button>
              </>
            ) : (
              <Button variant="outline" onClick={() => { setDraft(props.layout); setEditing(true); }}><PencilIcon /> Edit</Button>
            )}
          </div>
        )}
      </header>

      {sections.length === 0 && !editing && (
        <div className="rounded-xl border border-dashed p-10 text-center">
          <p className="font-medium">This dashboard is empty</p>
          <p className="mt-1 text-sm text-muted-foreground">Edit it to add widgets, or ask your AI to design it.</p>
        </div>
      )}

      {sections.map((section) => {
        const widgets = layout.widgets.filter((w) => w.sectionId === section.id);
        return (
          <section key={section.id} className="grid gap-3" aria-labelledby={`h-${section.id}`}>
            <div className="flex items-center gap-2">
              {editing ? (
                <Input
                  value={section.title}
                  aria-label="Section title"
                  onChange={(e) => setDraft((d) => ({ ...d, sections: d.sections.map((s) => (s.id === section.id ? { ...s, title: e.target.value } : s)) }))}
                  className="h-8 max-w-xs text-sm font-medium"
                />
              ) : (
                <>
                  <h2 id={`h-${section.id}`} className="text-sm font-medium text-muted-foreground">{section.title}</h2>
                  <button
                    type="button"
                    onClick={() => toggleSection(section.id)}
                    aria-expanded={!collapsed[section.id]}
                    aria-controls={`body-${section.id}`}
                    aria-label={`${collapsed[section.id] ? "Expand" : "Collapse"} ${section.title}`}
                    className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    <ChevronDownIcon className={cn("size-4 transition-transform", collapsed[section.id] && "-rotate-90")} />
                  </button>
                </>
              )}
              {editing && (
                <div className="ml-auto flex gap-1">
                  <Button size="sm" variant="outline" onClick={() => setAdding(section.id)}><PlusIcon /> Widget</Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove section ${section.title}`}
                    onClick={() => setDraft((d) => ({ ...d, sections: d.sections.filter((s) => s.id !== section.id), widgets: d.widgets.filter((w) => w.sectionId !== section.id) }))}
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              )}
            </div>
            <div id={`body-${section.id}`}>
            {!editing && collapsed[section.id] ? (
              <div className="flex flex-wrap gap-2">
                {sectionSummary(widgets, data).map((c) => (
                  <span key={c.label} className={cn("inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium", c.className)}>{c.label}</span>
                ))}
              </div>
            ) : singleColumn || !mounted ? (
              <div className="grid gap-3">
                {[...widgets].sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x).map((w) => (
                  <WidgetCard key={w.id} widget={w} data={data} editing={editing} sections={sections} setDraft={setDraft} className="min-h-24" />
                ))}
              </div>
            ) : (
              <ReactGridLayout
                width={width}
                layout={widgets.map((w) => {
                  const def = defs.get(w.type);
                  return { i: w.id, ...w.position, minW: def?.minSize.w, minH: def?.minSize.h, maxW: def?.maxSize.w, maxH: def?.maxSize.h };
                })}
                gridConfig={{ cols: 12, rowHeight: 52, margin: [12, 12], containerPadding: [0, 0] }}
                dragConfig={{ enabled: editing, cancel: ".no-drag" }}
                resizeConfig={{ enabled: editing }}
                compactor={verticalCompactor}
                onLayoutChange={(l) => editing && updateSectionPositions(section.id, l)}
              >
                {widgets.map((w) => (
                  <div key={w.id}>
                    <WidgetCard widget={w} data={data} editing={editing} sections={sections} setDraft={setDraft} className="h-full" />
                  </div>
                ))}
              </ReactGridLayout>
            )}
            </div>
            {editing && widgets.length === 0 && <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">Empty section. Add a widget.</p>}
          </section>
        );
      })}

      {editing && (
        <Button
          variant="outline"
          className="justify-self-start"
          onClick={() => setDraft((d) => ({ ...d, sections: [...d.sections, { id: tempId("sec"), title: `Section ${d.sections.length + 1}` }] }))}
        >
          <PlusIcon /> Add section
        </Button>
      )}

      <AddWidgetDialog
        open={adding !== null}
        onClose={() => setAdding(null)}
        defs={props.widgetDefs}
        resources={props.orgResources}
        products={props.products}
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

function WidgetCard({
  widget,
  data,
  editing,
  sections,
  setDraft,
  className,
}: {
  widget: Widget;
  data: WidgetData;
  editing: boolean;
  sections: Section[];
  setDraft: React.Dispatch<React.SetStateAction<Layout>>;
  className?: string;
}) {
  const heading = widgetTitle(widget, data);
  return (
    <div className={cn("group/widget @container relative flex flex-col overflow-hidden rounded-xl border bg-card p-4 shadow-xs", editing && "cursor-move ring-brand/30 hover:ring-2", className)}>
      {heading && <div className="mb-2 truncate text-xs font-medium uppercase tracking-wide text-muted-foreground">{heading}</div>}
      <div className="min-h-0 flex-1">
        <WidgetBody widget={widget} data={data} />
      </div>
      {editing && (
        <div className="no-drag absolute right-2 top-2 flex items-center gap-1 rounded-lg bg-card/95 p-0.5 opacity-0 shadow-sm transition-opacity focus-within:opacity-100 group-hover/widget:opacity-100">
          {sections.length > 1 && (
            // Keyboard-accessible alternative to drag-and-drop across sections (WCAG 2.2, 2.5.7).
            <select
              aria-label="Move to section"
              value={widget.sectionId}
              onChange={(e) => setDraft((d) => ({ ...d, widgets: d.widgets.map((w) => (w.id === widget.id ? { ...w, sectionId: e.target.value, position: { ...w.position, x: 0, y: 1000 } } : w)) }))}
              className="h-7 rounded-md border bg-background px-1 text-xs"
            >
              {sections.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
            </select>
          )}
          <button
            type="button"
            aria-label="Remove widget"
            className="grid size-7 place-items-center rounded-md border bg-background text-muted-foreground hover:text-destructive"
            onClick={() => setDraft((d) => ({ ...d, widgets: d.widgets.filter((w) => w.id !== widget.id) }))}
          >
            <Trash2Icon className="size-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

function AddWidgetDialog({
  open,
  onClose,
  defs,
  resources,
  products,
  onAdd,
}: {
  open: boolean;
  onClose: () => void;
  defs: WidgetDef[];
  resources: ResourceRow[];
  products: { id: string; name: string }[];
  onAdd: (w: Omit<Widget, "id" | "sectionId" | "position">) => void;
}) {
  const [type, setType] = useState("app-link");
  const [resourceId, setResourceId] = useState<string>("");
  const [productId, setProductId] = useState<string>("");
  const [resourceType, setResourceType] = useState<string>("any");
  const [text, setText] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const def = defs.find((d) => d.type === type);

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
      case "markdown":
        return { type, config: { text } };
      default:
        return { type, config: HEALTH_TYPES.has(type) && productId ? { productId } : {} };
    }
  };
  const widget = build();

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Add a widget</DialogTitle></DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-2">
            <Label>Type</Label>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{defs.map((d) => <SelectItem key={d.type} value={d.type}>{d.title}</SelectItem>)}</SelectContent>
            </Select>
            {def && <p className="text-xs text-muted-foreground">{def.description}</p>}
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
            <fieldset className="grid max-h-56 gap-1 overflow-auto rounded-lg border p-2">
              <legend className="px-1 text-sm font-medium">Resources</legend>
              {resources.map((r) => (
                <label key={r.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={selected.includes(r.id)} onChange={(e) => setSelected((s) => (e.target.checked ? [...s, r.id] : s.filter((x) => x !== r.id)))} />
                  {r.displayName}
                </label>
              ))}
            </fieldset>
          )}
          {(type === "resource-list" || type === "product-summary" || HEALTH_TYPES.has(type)) && (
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
              <Label>Type</Label>
              <Select value={resourceType} onValueChange={setResourceType}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="any">Any type</SelectItem>
                  {Object.entries(TYPE_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          {type === "markdown" && <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} placeholder="Notes for your team" />}
        </div>
        <DialogFooter>
          <Button disabled={!widget} onClick={() => widget && onAdd(widget)}>Add widget</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
