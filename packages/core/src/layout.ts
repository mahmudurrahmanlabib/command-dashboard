/**
 * Dashboard layout document, schema version 1 (PRD 8.7).
 *
 * A dashboard has sections, and each section is its own 12-column grid. Each
 * widget has a stable id, a section, a type, typed config and a position. AI
 * clients may leave out ids and positions for new widgets; normalizeLayout
 * assigns ids and auto-places them.
 */
import { z } from "zod";
import { newId } from "@command/db/ids";
import { WIDGETS, WIDGET_TYPES } from "./widgets";

export const GRID_COLUMNS = 12;
export const MAX_SECTIONS = 30;
export const MAX_WIDGETS = 200;

const position = z.object({
  x: z.number().int().min(0).max(GRID_COLUMNS - 1),
  y: z.number().int().min(0).max(10_000),
  w: z.number().int().min(1).max(GRID_COLUMNS),
  h: z.number().int().min(1).max(24),
});
export type Position = z.infer<typeof position>;

const sectionInput = z.object({
  id: z.string().startsWith("sec_").max(40).optional(),
  title: z.string().trim().min(1).max(80),
});

const widgetInput = z.object({
  id: z.string().startsWith("wid_").max(40).optional(),
  /** Section id, or the section's title when it's new in this same layout. */
  section: z.string().min(1).max(80),
  type: z.enum(WIDGET_TYPES),
  title: z.string().trim().max(80).optional(),
  resourceId: z.string().startsWith("res_").optional(),
  config: z.record(z.string(), z.unknown()).default({}),
  position: position.optional(),
});

/** Per-dashboard settings: how often an open dashboard refreshes itself (0 = never). */
const settingsInput = z
  .object({
    refreshSeconds: z.union([z.literal(0), z.literal(30), z.literal(60), z.literal(300), z.literal(900)]).default(0),
  })
  .strict();
export type LayoutSettings = z.infer<typeof settingsInput>;

export const layoutInputSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  sections: z.array(sectionInput).max(MAX_SECTIONS),
  widgets: z.array(widgetInput).max(MAX_WIDGETS),
  settings: settingsInput.optional(),
});
export type LayoutInput = z.input<typeof layoutInputSchema>;

export type Section = { id: string; title: string };
export type Widget = {
  id: string;
  sectionId: string;
  type: string;
  title?: string;
  resourceId?: string;
  config: Record<string, unknown>;
  position: Position;
};
export type Layout = { schemaVersion: 1; sections: Section[]; widgets: Widget[]; settings?: LayoutSettings };

export const EMPTY_LAYOUT: Layout = { schemaVersion: 1, sections: [], widgets: [] };

export type LayoutIssue = { path: string; message: string };

/**
 * Parse, assign ids, resolve section references, validate widget configs and
 * auto-place widgets that have no position. Returns issues instead of
 * throwing, so a preview can show every problem at once.
 */
export function normalizeLayout(input: unknown): { layout?: Layout; issues: LayoutIssue[] } {
  const parsed = layoutInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    };
  }
  const issues: LayoutIssue[] = [];
  const sections: Section[] = [];
  const sectionByKey = new Map<string, Section>();
  const seenIds = new Set<string>();

  parsed.data.sections.forEach((s, i) => {
    const section = { id: s.id ?? newId("section"), title: s.title };
    if (seenIds.has(section.id)) issues.push({ path: `sections.${i}.id`, message: "Duplicate section id" });
    seenIds.add(section.id);
    sections.push(section);
    sectionByKey.set(section.id, section);
    if (!sectionByKey.has(`title:${s.title.toLowerCase()}`)) sectionByKey.set(`title:${s.title.toLowerCase()}`, section);
  });

  const widgets: Widget[] = [];
  parsed.data.widgets.forEach((w, i) => {
    const path = `widgets.${i}`;
    const section = sectionByKey.get(w.section) ?? sectionByKey.get(`title:${w.section.toLowerCase()}`);
    if (!section) {
      issues.push({ path: `${path}.section`, message: `Unknown section "${w.section}"` });
      return;
    }
    const def = WIDGETS.get(w.type)!;
    const config = def.config.safeParse(w.config);
    if (!config.success) {
      for (const issue of config.error.issues) {
        issues.push({ path: `${path}.config.${issue.path.join(".")}`, message: issue.message });
      }
      return;
    }
    if (def.resource?.required && !w.resourceId) {
      issues.push({ path: `${path}.resourceId`, message: `Widget type "${w.type}" needs a resourceId` });
      return;
    }
    if (!def.resource && w.resourceId) {
      issues.push({ path: `${path}.resourceId`, message: `Widget type "${w.type}" doesn't take a resourceId` });
      return;
    }
    const id = w.id ?? newId("widget");
    if (seenIds.has(id)) {
      issues.push({ path: `${path}.id`, message: "Duplicate widget id" });
      return;
    }
    seenIds.add(id);
    let pos = w.position;
    if (pos) {
      if (pos.x + pos.w > GRID_COLUMNS) issues.push({ path: `${path}.position`, message: "Widget extends past the 12-column grid" });
      if (pos.w < def.minSize.w || pos.h < def.minSize.h) {
        issues.push({ path: `${path}.position`, message: `Smaller than the minimum size ${def.minSize.w}x${def.minSize.h}` });
      }
      pos = { ...pos, w: Math.min(pos.w, def.maxSize.w), h: Math.min(pos.h, def.maxSize.h) };
    }
    widgets.push({
      id,
      sectionId: section.id,
      type: w.type,
      ...(w.title ? { title: w.title } : {}),
      ...(w.resourceId ? { resourceId: w.resourceId } : {}),
      config: config.data,
      position: pos ?? { x: -1, y: -1, ...def.defaultSize },
    });
  });

  if (issues.length) return { issues };
  const settings = parsed.data.settings && parsed.data.settings.refreshSeconds ? { settings: parsed.data.settings } : {};
  return { layout: { schemaVersion: 1, sections, widgets: autoPlace(sections, widgets), ...settings }, issues };
}

/** Put unplaced widgets (x = -1) on new rows at the bottom of their section, left to right. */
function autoPlace(sections: Section[], widgets: Widget[]): Widget[] {
  const result = widgets.map((w) => ({ ...w, position: { ...w.position } }));
  for (const section of sections) {
    const inSection = result.filter((w) => w.sectionId === section.id);
    let bottom = Math.max(0, ...inSection.filter((w) => w.position.x >= 0).map((w) => w.position.y + w.position.h));
    let cursorX = 0;
    let rowHeight = 0;
    for (const w of inSection) {
      if (w.position.x >= 0) continue;
      if (cursorX + w.position.w > GRID_COLUMNS) {
        bottom += rowHeight;
        cursorX = 0;
        rowHeight = 0;
      }
      w.position.x = cursorX;
      w.position.y = bottom;
      cursorX += w.position.w;
      rowHeight = Math.max(rowHeight, w.position.h);
    }
  }
  return result;
}

/** Every resource and product id a layout refers to, for permission checks. */
export function layoutReferences(layout: Layout): { resourceIds: string[]; productIds: string[] } {
  const resourceIds = new Set<string>();
  const productIds = new Set<string>();
  for (const w of layout.widgets) {
    if (w.resourceId) resourceIds.add(w.resourceId);
    const refs = WIDGETS.get(w.type)?.referencedIds(w.config);
    refs?.resourceIds.forEach((id) => resourceIds.add(id));
    refs?.productIds.forEach((id) => productIds.add(id));
  }
  return { resourceIds: [...resourceIds], productIds: [...productIds] };
}

/** Turn a stored layout back into input form, e.g. to modify it and re-normalize. */
export function toLayoutInput(layout: Layout): LayoutInput {
  return {
    schemaVersion: 1,
    sections: layout.sections.map((s) => ({ id: s.id, title: s.title })),
    widgets: layout.widgets.map((w) => ({
      id: w.id,
      section: w.sectionId,
      type: w.type,
      ...(w.title ? { title: w.title } : {}),
      ...(w.resourceId ? { resourceId: w.resourceId } : {}),
      config: w.config,
      position: w.position,
    })),
    ...(layout.settings ? { settings: layout.settings } : {}),
  };
}

/** Read a layout from the database (stored form uses sectionId) and re-validate it. */
export function parseStoredLayout(value: unknown): Layout {
  const v = value as Partial<Layout> | null;
  if (!v || !Array.isArray(v.sections) || !Array.isArray(v.widgets)) return EMPTY_LAYOUT;
  const { layout, issues } = normalizeLayout(toLayoutInput(v as Layout));
  if (!layout) {
    console.warn("[layout] stored layout failed validation", issues.slice(0, 5));
    return EMPTY_LAYOUT;
  }
  return layout;
}
