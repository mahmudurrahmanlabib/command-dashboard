/** The content calendar (ADR-0019): who sees and changes it, direct AI writes, undo, import, and where else it shows. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, schema, type Database } from "@command/db";
import {
  AuthContext,
  createContent,
  getContent,
  getContentEvents,
  getContentSchedule,
  importContent,
  listContent,
  listContentVersions,
  redactContentForShare,
  restoreContentVersion,
  updateContent,
} from "../src/index";
import { TEST_DB_URL } from "./setup";

let db: Database;
let pool: { end: () => Promise<void> };
const A = "org_cta";
const B = "org_ctb";
const RO = "org_ctro";
const ui = (userId: string) => AuthContext.load(db, { userId, via: "ui", isInstanceAdmin: false });
const ai = (userId: string, scopes = ["content:read", "content:write"]) => AuthContext.load(db, { userId, via: "mcp", clientId: "ct-client", scopes: new Set(scopes), isInstanceAdmin: false });

beforeAll(async () => {
  ({ db, pool } = createDb(TEST_DB_URL));
  const now = new Date();
  await db.insert(schema.user).values(["owner", "editor", "viewer", "other"].map((n) => ({ id: `usr_ct${n}`, name: `Ct ${n}`, email: `ct${n}@test.test`, role: "user", createdAt: now, updatedAt: now })));
  await db.insert(schema.organization).values([A, B, RO].map((id) => ({ id, name: id, slug: id, createdAt: now })));
  await db.insert(schema.organizationSettings).values({ organizationId: RO, aiAccess: "read" });
  await db.insert(schema.member).values(
    [["owner", A, "owner"], ["owner", RO, "owner"], ["editor", A, "editor"], ["viewer", A, "viewer"], ["other", B, "owner"]].map(([u, o, role], i) => ({ id: `ctm${i}`, organizationId: o!, userId: `usr_ct${u}`, role: role!, createdAt: now })),
  );
});
afterAll(() => pool.end());

const make = async (title: string, extra: object = {}) => createContent(db, await ui("usr_ctowner"), { organizationId: A, title, date: "2027-03-02", posts: [{ platform: "X", time: "18:00", text: "one" }, { platform: "Bluesky", time: "09:00", text: "two", status: "parked" }], ...extra });

describe("who can use it", () => {
  it("editors change it, viewers read it, outsiders find nothing", async () => {
    const c = await make("Access");
    await updateContent(db, await ui("usr_cteditor"), { id: c.id, title: "Access 2" });
    const viewer = await ui("usr_ctviewer");
    expect((await getContent(db, viewer, c.id)).canEdit).toBe(false);
    await expect(updateContent(db, viewer, { id: c.id, title: "No" })).rejects.toMatchObject({ code: "forbidden" });
    const other = await ui("usr_ctother");
    await expect(getContent(db, other, c.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(updateContent(db, other, { id: c.id, title: "No" })).rejects.toMatchObject({ code: "not_found" });
    await expect(listContentVersions(db, other, c.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(createContent(db, other, { organizationId: A, title: "No" })).rejects.toMatchObject({ code: "not_found" });
    expect((await listContent(db, other, { organizationId: A })).total).toBe(0);
  });
});

describe("AI clients", () => {
  it("write directly, only with the scope and only where AI may write", async () => {
    const c = await createContent(db, await ai("usr_ctowner"), { organizationId: A, title: "From AI" });
    expect(c.revision).toBe(1);
    await expect(createContent(db, await ai("usr_ctowner", ["content:read"]), { organizationId: A, title: "No" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(getContent(db, await ai("usr_ctowner", ["resource:read"]), c.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(createContent(db, await ai("usr_ctowner"), { organizationId: RO, title: "No" })).rejects.toMatchObject({ code: "ai_access_disabled" });
    await expect(createContent(db, await ai("usr_ctviewer"), { organizationId: A, title: "No" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(importContent(db, await ai("usr_ctowner"), A, {})).rejects.toMatchObject({ code: "forbidden" });
  });

  it("must name the revision they read, so they never overwrite a person's edit", async () => {
    const c = await make("Race");
    const me = await ai("usr_ctowner");
    await expect(updateContent(db, me, { id: c.id, title: "Blind" })).rejects.toMatchObject({ code: "invalid" });
    await updateContent(db, await ui("usr_ctowner"), { id: c.id, title: "Mine" });
    await expect(updateContent(db, me, { id: c.id, baseRevision: 1, title: "Stale" })).rejects.toMatchObject({ code: "conflict" });
    expect((await getContent(db, me, c.id)).title).toBe("Mine");
  });
});

describe("changes", () => {
  it("touch only what was given, and can be undone", async () => {
    const c = await make("Undo", { brief: { first: "Hi", needs: "A camera" } });
    const owner = await ui("usr_ctowner");
    const x = c.posts.find((p) => p.platform === "X")!;
    const after = await updateContent(db, await ai("usr_ctowner"), { id: c.id, baseRevision: 1, brief: { first: "Hello", needs: "" }, posts: [{ id: x.id, text: "new" }, { platform: "Threads" }] });
    expect(after.brief).toEqual({ first: "Hello" });
    expect(after.posts.map((p) => [p.platform, p.text])).toEqual([["X", "new"], ["Bluesky", "two"], ["Threads", ""]]);
    expect(after.date).toBe("2027-03-02");
    const [v] = await listContentVersions(db, owner, c.id);
    expect(v).toMatchObject({ revision: 1, via: "mcp", replacedBy: "Ct owner" });
    const back = await restoreContentVersion(db, owner, c.id, 1);
    expect(back.brief).toEqual({ first: "Hi", needs: "A camera" });
    expect(back.posts).toEqual(c.posts);
    expect(back.revision).toBe(3);
    expect((await restoreContentVersion(db, owner, c.id, 2)).posts).toHaveLength(3);
  });

  it("refuse another item's post, a bad day, and unsafe links", async () => {
    const [a, b] = [await make("P1"), await make("P2")];
    const owner = await ui("usr_ctowner");
    await expect(updateContent(db, owner, { id: a.id, posts: [{ id: b.posts[0]!.id, text: "x" }] })).rejects.toMatchObject({ code: "not_found" });
    expect((await getContent(db, owner, a.id)).revision).toBe(1);
    await expect(make("Bad", { date: "2027-02-30" })).rejects.toThrow();
    await expect(make("Bad", { posts: [{ platform: "X", link: "javascript:alert(1)" }] })).rejects.toThrow();
  });

  it("archive instead of deleting", async () => {
    const c = await make("Gone");
    const owner = await ui("usr_ctowner");
    await updateContent(db, owner, { id: c.id, archived: true });
    expect((await listContent(db, owner, { query: "Gone" })).total).toBe(0);
    expect((await listContent(db, owner, { query: "Gone", archived: true })).total).toBe(1);
  });
});

it("imports a file once, and keeps later edits when it's imported again", async () => {
  const owner = await ui("usr_ctowner");
  const file = { format: "command-content/1", items: [{ externalId: "e1", title: "One", type: "idea" }, { externalId: "e2", title: "Two", date: "2027-04-01" }] };
  expect(await importContent(db, owner, A, file)).toEqual({ added: 2, skipped: 0 });
  const { items } = await listContent(db, owner, { query: "Two" });
  await updateContent(db, owner, { id: items[0]!.id, title: "Two, edited" });
  expect(await importContent(db, owner, A, file)).toEqual({ added: 0, skipped: 2 });
  expect((await listContent(db, owner, { query: "Two" })).items.map((i) => i.title)).toEqual(["Two, edited"]);
});

it("shows on the main calendar at its first live post, and never as a meeting", async () => {
  const c = await make("On calendar", { date: "2027-05-03" });
  await make("A task", { type: "task", date: "2027-05-03", posts: [] });
  const { events, calendars } = await getContentEvents(db, await ui("usr_ctviewer"), { fromDay: "2027-05-03", toDay: "2027-05-04", timeZone: "Asia/Tokyo" });
  expect(calendars.map((c) => [c.name, c.canEdit])).toEqual([["Posts", false], ["Tasks", false]]);
  expect(events).toHaveLength(2);
  // 18:00, not the parked 09:00.
  expect(events.find((e) => e.id === c.id)).toMatchObject({ startsAt: "2027-05-03T09:00:00.000Z", allDay: false, isMeeting: false, conflict: false });
  expect(events.find((e) => e.title === "A task")).toMatchObject({ allDay: true, startDate: "2027-05-03", endDate: "2027-05-04" });
  expect(await getContentEvents(db, await ui("usr_ctother"), { fromDay: "2027-05-03", toDay: "2027-05-04", timeZone: "UTC" })).toEqual({ events: [], calendars: [] });
});

it("shares only posts, without who does them or parked platforms", async () => {
  await make("Shared", { date: "2027-06-01", assignee: "Someone" });
  await make("Private task", { type: "task", date: "2027-06-01" });
  const data = redactContentForShare(await getContentSchedule(db, AuthContext.forShare({ id: "s", dashboardId: "d", organizationId: A, includeFinancial: false }), { organizationId: A, today: "2027-06-01", days: 7 }));
  expect(data.items).toHaveLength(1);
  expect(data.items[0]).toMatchObject({ title: "Shared", assignee: null });
  expect(data.items[0]!.posts.map((p) => p.platform)).toEqual(["X"]);
});
