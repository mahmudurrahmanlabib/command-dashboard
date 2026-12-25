/**
 * The content calendar (ADR-0019): posts to make, tasks for people and ideas,
 * each in one organization. Unlike everything else in Command, an AI client
 * with the content:write scope changes it directly, without a change set. In
 * return every change keeps the version before it, AI clients must say which
 * revision they read, and nothing here is deleted: items are archived.
 */
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { newId, schema, type Tx } from "@command/db";
import { z } from "zod";
import type { AuthContext } from "./authz";
import { recordAudit } from "./audit";
import type { CalendarView, UnifiedEvent } from "./calendar";
import { CommandError, notFound } from "./errors";
import { addDays, startOfZonedDay, zonedTimeToUtc, parseDay } from "./tz";

const item = schema.contentItem;
const post = schema.contentPost;

export const CONTENT_TYPES = ["post", "task", "idea"] as const;
export const CONTENT_STAGES = ["todo", "making", "editing", "ready", "done"] as const;
/** parked: written for an account that isn't in use yet, so it's kept out of the way. */
export const POST_STATUSES = ["todo", "scheduled", "posted", "skipped", "parked"] as const;
export type ContentType = (typeof CONTENT_TYPES)[number];
export type ContentStage = (typeof CONTENT_STAGES)[number];
export type PostStatus = (typeof POST_STATUSES)[number];

/* Input ------------------------------------------------------------------------------- */

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine((d) => {
    const t = new Date(`${d}T00:00:00Z`);
    return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
  }, "That day doesn't exist");
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM");
const label = z.string().trim().max(80);
const link = z
  .string()
  .trim()
  .max(2000)
  .refine((u) => !u || /^https?:\/\/\S+$/i.test(u), "Must be an http(s) address");

export const BRIEF_FIELDS = ["first", "alt", "points", "shot", "steps", "question", "needs", "angle", "series", "why", "notes", "link", "by"] as const;
const briefSchema = z.partialRecord(z.enum(BRIEF_FIELDS), z.string().max(6000));

const postInput = z
  .object({
    /** Leave out to add a post. */
    id: z.string().startsWith("cpo_").optional(),
    platform: label.min(1).optional(),
    time: time.nullable().optional(),
    text: z.string().max(20_000).optional(),
    media: z.string().max(1000).nullable().optional(),
    note: z.string().max(2000).nullable().optional(),
    link: link.nullable().optional(),
    who: label.nullable().optional(),
    status: z.enum(POST_STATUSES).optional(),
  })
  .strict();

const fields = {
  type: z.enum(CONTENT_TYPES).optional(),
  title: z.string().trim().min(1).max(300),
  brand: label.nullable().optional(),
  format: label.nullable().optional(),
  date: day.nullable().optional(),
  stage: z.enum(CONTENT_STAGES).optional(),
  assignee: label.nullable().optional(),
  /** Only the fields given change. An empty string clears one. */
  brief: briefSchema.optional(),
  /** Only the posts given change. */
  posts: z.array(postInput).max(40).optional(),
};

export const contentCreateSchema = z.object({ organizationId: z.string().min(1).max(64), ...fields }).strict();
export const contentUpdateSchema = z
  .object({ id: z.string().startsWith("cnt_"), baseRevision: z.number().int().min(1).optional(), ...fields, title: fields.title.optional(), archived: z.boolean().optional() })
  .strict();
export type ContentCreate = z.input<typeof contentCreateSchema>;
export type ContentUpdate = z.input<typeof contentUpdateSchema>;

/* Reading ------------------------------------------------------------------------------- */

export type ContentPostSummary = { id: string; platform: string; time: string | null; status: PostStatus; who: string | null };
export type ContentPostView = ContentPostSummary & { text: string; media: string | null; note: string | null; link: string | null };
export type ContentSummary = {
  id: string;
  organizationId: string;
  type: ContentType;
  title: string;
  brand: string | null;
  format: string | null;
  date: string | null;
  stage: ContentStage;
  assignee: string | null;
  revision: number;
  archived: boolean;
  canEdit: boolean;
  updatedAt: string;
  posts: ContentPostSummary[];
};
export type ContentView = Omit<ContentSummary, "posts"> & { brief: Record<string, string>; posts: ContentPostView[] };

type ItemRow = typeof item.$inferSelect;
type PostRow = typeof post.$inferSelect;

const base = (ctx: AuthContext, r: ItemRow) => ({
  id: r.id,
  organizationId: r.organizationId,
  type: r.type as ContentType,
  title: r.title,
  brand: r.brand,
  format: r.format,
  date: r.date,
  stage: r.stage as ContentStage,
  assignee: r.assignee,
  revision: r.revision,
  archived: r.archivedAt !== null,
  canEdit: ctx.can("content:write", r.organizationId),
  updatedAt: r.updatedAt.toISOString(),
});
const summary = (p: Pick<PostRow, "id" | "platform" | "time" | "status" | "who">): ContentPostSummary => ({ id: p.id, platform: p.platform, time: p.time, status: p.status as PostStatus, who: p.who });
const fullPost = (p: PostRow): ContentPostView => ({ ...summary(p), text: p.text, media: p.media, note: p.note, link: p.link });

export type ContentFilters = {
  organizationId?: string;
  type?: ContentType;
  /** First day, and the day after the last. */
  from?: string;
  to?: string;
  /** true: only what has no day yet. */
  undated?: boolean;
  brand?: string;
  assignee?: string;
  query?: string;
  archived?: boolean;
  limit?: number;
  offset?: number;
};

const like = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** What's on the content calendar, by day. The posts come without their text: getContent has it. */
export async function listContent(db: Tx, ctx: AuthContext, f: ContentFilters = {}): Promise<{ items: ContentSummary[]; total: number }> {
  const allowed = ctx.orgIdsWith("content:read");
  const orgIds = f.organizationId ? allowed.filter((o) => o === f.organizationId) : allowed;
  if (!orgIds.length) return { items: [], total: 0 };
  const where = and(
    inArray(item.organizationId, orgIds),
    f.archived ? sql`${item.archivedAt} is not null` : isNull(item.archivedAt),
    f.type ? eq(item.type, f.type) : undefined,
    f.undated ? isNull(item.date) : undefined,
    f.from ? gte(item.date, f.from) : undefined,
    f.to ? lt(item.date, f.to) : undefined,
    f.brand ? ilike(item.brand, f.brand.replace(/[\\%_]/g, (c) => `\\${c}`)) : undefined,
    f.assignee ? ilike(item.assignee, f.assignee.replace(/[\\%_]/g, (c) => `\\${c}`)) : undefined,
    f.query ? or(ilike(item.title, like(f.query)), sql`${item.brief}::text ilike ${like(f.query)}`) : undefined,
  );
  const [rows, [n]] = await Promise.all([
    db.select().from(item).where(where).orderBy(sql`${item.date} asc nulls last`, asc(item.type), asc(item.createdAt), asc(item.id)).limit(Math.min(f.limit ?? 500, 1000)).offset(f.offset ?? 0),
    db.select({ n: sql<number>`count(*)::int` }).from(item).where(where),
  ]);
  const posts = rows.length
    ? await db
        .select({ id: post.id, itemId: post.itemId, platform: post.platform, time: post.time, status: post.status, who: post.who })
        .from(post)
        .where(inArray(post.itemId, rows.map((r) => r.id)))
        .orderBy(asc(post.position), asc(post.id))
    : [];
  const byItem = new Map<string, ContentPostSummary[]>();
  for (const p of posts) byItem.set(p.itemId, [...(byItem.get(p.itemId) ?? []), summary(p)]);
  return { items: rows.map((r) => ({ ...base(ctx, r), posts: byItem.get(r.id) ?? [] })), total: n?.n ?? 0 };
}

async function readRow(db: Tx, ctx: AuthContext, id: string, lock = false): Promise<ItemRow> {
  const q = db.select().from(item).where(eq(item.id, id));
  const [row] = lock ? await q.for("update") : await q;
  if (!row || !ctx.can("content:read", row.organizationId)) throw notFound("Content");
  return row;
}
const postsOf = (db: Tx, itemId: string) => db.select().from(post).where(eq(post.itemId, itemId)).orderBy(asc(post.position), asc(post.id));

export async function getContent(db: Tx, ctx: AuthContext, id: string): Promise<ContentView> {
  const row = await readRow(db, ctx, id);
  return { ...base(ctx, row), brief: row.brief, posts: (await postsOf(db, id)).map(fullPost) };
}

/** The brands, people and platforms in use, for filters and suggestions. */
export async function getContentFacets(db: Tx, ctx: AuthContext) {
  const orgIds = ctx.orgIdsWith("content:read");
  if (!orgIds.length) return { brands: [], assignees: [], platforms: [], total: 0 };
  const live = and(inArray(item.organizationId, orgIds), isNull(item.archivedAt));
  const [brands, assignees, platforms, [n]] = await Promise.all([
    db.selectDistinct({ v: item.brand }).from(item).where(live),
    db.selectDistinct({ v: item.assignee }).from(item).where(live),
    db.selectDistinct({ v: post.platform }).from(post).innerJoin(item, eq(post.itemId, item.id)).where(live),
    db.select({ n: sql<number>`count(*)::int` }).from(item).where(live),
  ]);
  const list = (rows: { v: string | null }[]) => rows.map((r) => r.v).filter((v): v is string => !!v).sort((a, b) => a.localeCompare(b));
  return { brands: list(brands), assignees: list(assignees), platforms: list(platforms), total: n?.n ?? 0 };
}

/* Writing -------------------------------------------------------------------------------- */

const cleanBrief = (b: Record<string, string | undefined>) => Object.fromEntries(Object.entries(b).filter((e): e is [string, string] => !!e[1]?.trim()));
const orNull = (s: string | null | undefined) => (s ? s : null);

async function insertItem(tx: Tx, ctx: AuthContext, input: z.output<typeof contentCreateSchema>, externalId?: string): Promise<string> {
  const id = newId("contentItem");
  await tx.insert(item).values({
    id,
    organizationId: input.organizationId,
    type: input.type ?? "post",
    title: input.title,
    brand: orNull(input.brand),
    format: orNull(input.format),
    date: input.date ?? null,
    stage: input.stage ?? "todo",
    assignee: orNull(input.assignee),
    brief: cleanBrief(input.brief ?? {}),
    externalId: externalId ?? null,
    source: ctx.principal.via,
  });
  const posts = (input.posts ?? []).map((p, i) => {
    if (p.id) throw new CommandError("invalid", "A new item's posts can't have ids");
    return newPost(id, p, i);
  });
  if (posts.length) await tx.insert(post).values(posts);
  return id;
}

function newPost(itemId: string, p: z.output<typeof postInput>, position: number): typeof post.$inferInsert {
  if (!p.platform) throw new CommandError("invalid", "A new post needs a platform");
  return {
    id: newId("contentPost"),
    itemId,
    platform: p.platform,
    time: p.time ?? null,
    text: p.text ?? "",
    media: orNull(p.media),
    note: orNull(p.note),
    link: orNull(p.link),
    who: orNull(p.who),
    status: p.status ?? "todo",
    position,
  };
}

function audit(db: Tx, ctx: AuthContext, organizationId: string, action: string, targetId: string | undefined, details: Record<string, unknown>) {
  return recordAudit(db, {
    actorUserId: ctx.principal.userId,
    actorClientId: ctx.principal.clientId,
    via: ctx.principal.via,
    organizationId,
    action,
    targetType: "content",
    targetId,
    result: "success",
    details,
  });
}

export async function createContent(db: Tx, ctx: AuthContext, raw: ContentCreate): Promise<ContentView> {
  const input = contentCreateSchema.parse(raw);
  ctx.assert("content:write", input.organizationId);
  return db.transaction(async (tx) => {
    const id = await insertItem(tx, ctx, input);
    await audit(tx, ctx, input.organizationId, "content.created", id, { title: input.title });
    return getContent(tx, ctx, id);
  });
}

/** Keep the item as it is now, before a change replaces it. */
async function keepVersion(tx: Tx, ctx: AuthContext, row: ItemRow, posts: PostRow[]) {
  const { id: _id, organizationId: _org, externalId: _ext, createdAt: _c, updatedAt: _u, source: _s, revision, ...rest } = row;
  await tx.insert(schema.contentVersion).values({
    id: newId("contentVersion"),
    itemId: row.id,
    revision,
    snapshot: { ...rest, posts },
    replacedByUserId: ctx.principal.userId,
    replacedVia: ctx.principal.via,
  });
}

/** Change an item. Only what's given changes. AI clients must send the revision they read. */
export async function updateContent(db: Tx, ctx: AuthContext, raw: ContentUpdate): Promise<ContentView> {
  const input = contentUpdateSchema.parse(raw);
  return db.transaction(async (tx) => {
    const row = await readRow(tx, ctx, input.id, true);
    ctx.assert("content:write", row.organizationId);
    if (ctx.principal.via === "mcp" && input.baseRevision === undefined) {
      throw new CommandError("invalid", "Send baseRevision: the revision you read with get_content");
    }
    if (input.baseRevision !== undefined && input.baseRevision !== row.revision) {
      throw new CommandError("conflict", `Someone changed "${row.title}" in the meantime (it's at revision ${row.revision} now). Read it again first.`);
    }
    const existing = await postsOf(tx, row.id);
    await keepVersion(tx, ctx, row, existing);

    const { id: _id, baseRevision: _rev, posts, brief, archived, ...rest } = input;
    const set: Partial<typeof item.$inferInsert> = { revision: row.revision + 1, updatedAt: new Date() };
    if (rest.type !== undefined) set.type = rest.type;
    if (rest.title !== undefined) set.title = rest.title;
    if (rest.date !== undefined) set.date = rest.date;
    if (rest.stage !== undefined) set.stage = rest.stage;
    for (const k of ["brand", "format", "assignee"] as const) if (rest[k] !== undefined) set[k] = orNull(rest[k]);
    if (brief) set.brief = cleanBrief({ ...row.brief, ...brief });
    if (archived !== undefined) set.archivedAt = archived ? (row.archivedAt ?? new Date()) : null;
    await tx.update(item).set(set).where(eq(item.id, row.id));

    let position = Math.max(-1, ...existing.map((p) => p.position)) + 1;
    for (const p of posts ?? []) {
      if (!p.id) {
        await tx.insert(post).values(newPost(row.id, p, position++));
        continue;
      }
      if (!existing.some((e) => e.id === p.id)) throw notFound("Post");
      const { id: postId, ...patch } = p;
      const change = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined).map(([k, v]) => [k, k === "text" ? v : v === "" ? null : v]));
      if (change.platform === null) throw new CommandError("invalid", "A post needs a platform");
      if (Object.keys(change).length) await tx.update(post).set(change).where(eq(post.id, postId!));
    }
    await audit(tx, ctx, row.organizationId, "content.updated", row.id, { title: rest.title ?? row.title, changed: Object.keys(input).filter((k) => k !== "id" && k !== "baseRevision") });
    return getContent(tx, ctx, row.id);
  });
}

export type ContentVersionView = { revision: number; title: string; replacedAt: string; replacedBy: string | null; via: string };

export async function listContentVersions(db: Tx, ctx: AuthContext, id: string): Promise<ContentVersionView[]> {
  await readRow(db, ctx, id);
  const v = schema.contentVersion;
  const rows = await db
    .select({ revision: v.revision, snapshot: v.snapshot, createdAt: v.createdAt, via: v.replacedVia, name: schema.user.name })
    .from(v)
    .leftJoin(schema.user, eq(schema.user.id, v.replacedByUserId))
    .where(eq(v.itemId, id))
    .orderBy(desc(v.revision))
    .limit(50);
  return rows.map((r) => ({ revision: r.revision, title: String(r.snapshot.title ?? ""), replacedAt: r.createdAt.toISOString(), replacedBy: r.name, via: r.via }));
}

/** Put an item back to an earlier version. That is a change too, so it can be undone. */
export async function restoreContentVersion(db: Tx, ctx: AuthContext, id: string, revision: number): Promise<ContentView> {
  return db.transaction(async (tx) => {
    const row = await readRow(tx, ctx, id, true);
    ctx.assert("content:write", row.organizationId);
    const v = schema.contentVersion;
    const [old] = await tx.select().from(v).where(and(eq(v.itemId, id), eq(v.revision, revision)));
    if (!old) throw notFound("Version");
    await keepVersion(tx, ctx, row, await postsOf(tx, id));
    const s = old.snapshot as unknown as Omit<ItemRow, "archivedAt"> & { archivedAt: string | null; posts: PostRow[] };
    await tx
      .update(item)
      .set({
        type: s.type, title: s.title, brand: s.brand, format: s.format, date: s.date, stage: s.stage, assignee: s.assignee, brief: s.brief,
        archivedAt: s.archivedAt ? new Date(s.archivedAt) : null,
        revision: row.revision + 1,
        updatedAt: new Date(),
      })
      .where(eq(item.id, id));
    await tx.delete(post).where(eq(post.itemId, id));
    if (s.posts.length) await tx.insert(post).values(s.posts);
    await audit(tx, ctx, row.organizationId, "content.restored", id, { title: s.title, revision });
    return getContent(tx, ctx, id);
  });
}

/* Import ----------------------------------------------------------------------------------- */

export const contentImportSchema = z.object({
  format: z.literal("command-content/1"),
  items: z.array(z.object({ externalId: z.string().min(1).max(200), ...fields }).strict()).min(1).max(2000),
});

/** Add items from a file. Anything imported before is left as it is now. People only. */
export async function importContent(db: Tx, ctx: AuthContext, organizationId: string, raw: unknown): Promise<{ added: number; skipped: number }> {
  ctx.assert("content:write", organizationId);
  if (ctx.principal.via === "mcp") throw new CommandError("forbidden", "Only a person can import a file");
  const file = contentImportSchema.parse(raw);
  return db.transaction(async (tx) => {
    // One import at a time per organization, so two at once can't add the same items.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`content-import:${organizationId}`}))`);
    const have = await tx.select({ e: item.externalId }).from(item).where(and(eq(item.organizationId, organizationId), sql`${item.externalId} is not null`));
    const seen = new Set(have.map((h) => h.e));
    let added = 0;
    for (const { externalId, ...rest } of file.items) {
      if (seen.has(externalId)) continue;
      seen.add(externalId);
      await insertItem(tx, ctx, { organizationId, ...rest }, externalId);
      added++;
    }
    await audit(tx, ctx, organizationId, "content.imported", undefined, { added, skipped: file.items.length - added });
    return { added, skipped: file.items.length - added };
  });
}

/* On the main calendar and dashboards ------------------------------------------------------- */

/** Two calendars, so people can hide tasks and keep posts. */
const CALENDARS = { post: { id: "content-posts", name: "Posts" }, task: { id: "content-tasks", name: "Tasks" } } as const;
const PALETTE = ["#f472b6", "#5ed2c8", "#b79cff", "#f5c84b", "#7ab4ff", "#4ade80", "#ff9a3d"];
export function brandColor(brand: string | null): string {
  if (!brand) return "#9ca3af";
  let h = 0;
  for (const ch of brand) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length]!;
}

/** The time an item first goes out: its earliest post that isn't skipped or parked. */
export function firstTime(posts: ContentPostSummary[]): string | null {
  return posts.filter((p) => p.time && p.status !== "skipped" && p.status !== "parked").map((p) => p.time!).sort()[0] ?? null;
}

export type ContentScheduleData = { items: ContentSummary[]; days: number; today: string };

/** A dashboard's upcoming posts (never tasks or ideas), from the viewer's today. */
export async function getContentSchedule(db: Tx, ctx: AuthContext, opts: { organizationId?: string; today: string; days: number }): Promise<ContentScheduleData> {
  const { items } = await listContent(db, ctx, { organizationId: opts.organizationId, type: "post", from: opts.today, to: addDays(opts.today, opts.days), limit: 60 });
  return { items, days: opts.days, today: opts.today };
}

/** What a share link keeps of a post: the day, what it's called, and where it goes out. */
export function redactContentForShare(d: ContentScheduleData): ContentScheduleData {
  return { ...d, items: d.items.map((c) => ({ ...c, assignee: null, canEdit: false, posts: c.posts.filter((p) => p.status !== "parked" && p.status !== "skipped").map((p) => ({ ...p, who: null })) })) };
}

/**
 * Dated content as events, so the unified calendar shows it beside meetings.
 * Times are what people wrote, placed in the viewer's time zone. They never
 * count as meetings or conflicts.
 */
export async function getContentEvents(db: Tx, ctx: AuthContext, opts: { fromDay: string; toDay: string; timeZone: string }): Promise<{ events: UnifiedEvent[]; calendars: CalendarView[] }> {
  const { items } = await listContent(db, ctx, { from: opts.fromDay, to: opts.toDay, limit: 1000 });
  if (!items.length && !(await getContentFacets(db, ctx)).total) return { events: [], calendars: [] };
  const events = items.map((c): UnifiedEvent => {
    const at = firstTime(c.posts);
    const cal = CALENDARS[c.type === "task" ? "task" : "post"];
    const start = at ? zonedTimeToUtc({ ...parseDay(c.date!), hour: Number(at.slice(0, 2)), minute: Number(at.slice(3)) }, opts.timeZone) : startOfZonedDay(c.date!, opts.timeZone);
    const end = at ? new Date(start.getTime() + 30 * 60_000) : startOfZonedDay(addDays(c.date!, 1), opts.timeZone);
    return {
      key: c.id, id: c.id, title: c.title, description: null, location: null, htmlUrl: null, meetingUrl: null, status: "confirmed",
      startsAt: start.toISOString(), endsAt: end.toISOString(), allDay: !at, startDate: at ? null : c.date, endDate: at ? null : addDays(c.date!, 1),
      timeZone: opts.timeZone, busy: false, organizerEmail: null, organizerName: null, attendeeCount: 0, attendees: [], selfResponse: null,
      source: "content", isMeeting: false, calendarId: cal.id, calendarName: cal.name, color: brandColor(c.brand), provider: "content", connectionId: "content",
      organizationId: c.organizationId, context: { organizationId: c.organizationId, productId: null, category: null },
      sources: [{ eventId: c.id, calendarId: cal.id, calendarName: cal.name, provider: "content", connectionName: "Content calendar", htmlUrl: null, source: "content" }],
      conflict: false, canEdit: false, removed: false,
    };
  });
  return {
    events,
    calendars: Object.values(CALENDARS).map((cal, i) => ({
      id: cal.id, connectionId: "content", connectionName: "Content calendar", provider: "content", organizationId: null, name: cal.name, kind: "content",
      color: PALETTE[i]!, timeZone: null, isPrimary: false, accessRole: "reader", included: true, category: null, contextOrganizationId: null, contextProductId: null,
      lastSyncedAt: null, connectionError: null, connectionEnabled: true, canEdit: false, canCreate: false,
    })),
  };
}
