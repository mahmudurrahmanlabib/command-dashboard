import { AuthContext, listDashboards, listOrganizations, listProducts, searchResources, type Principal } from "@command/core";
import { getDb } from "@command/db";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

/** ⌘K search. Same filters as the rest of the app: core decides what the viewer can see. */
export async function GET(request: Request) {
  const session = await getSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  const user = session.user as { id: string; role?: string | null; twoFactorRequired?: boolean | null; twoFactorEnabled?: boolean | null };
  if (user.twoFactorRequired && !user.twoFactorEnabled) return Response.json({ error: "two_factor_required" }, { status: 403 });

  const principal: Principal = { userId: user.id, via: "ui", isInstanceAdmin: user.role === "admin" };
  const db = getDb();
  const ctx = await AuthContext.load(db, principal);
  const q = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, 200);
  const needle = q.toLowerCase();
  const has = (s: string | null | undefined) => !needle || (s ?? "").toLowerCase().includes(needle);

  const [orgs, products, dashboards, resources] = await Promise.all([
    listOrganizations(db, ctx),
    listProducts(db, ctx),
    listDashboards(db, ctx),
    searchResources(db, ctx, { query: q || undefined, limit: q ? 12 : 6 }),
  ]);
  const orgName = new Map(orgs.map((o) => [o.id, o.name]));

  const hits = [
    ...orgs.filter((o) => has(o.name)).slice(0, 5).map((o) => ({ kind: "organization", id: o.id, title: o.name, subtitle: "Organization", href: `/o/${o.id}`, logo: o.logo })),
    ...products.filter((p) => has(p.name)).slice(0, 6).map((p) => ({ kind: "product", id: p.id, title: p.name, subtitle: orgName.get(p.organizationId) ?? "", href: `/p/${p.id}` })),
    ...dashboards.filter((d) => has(d.title)).slice(0, 4).map((d) => ({ kind: "dashboard", id: d.id, title: d.title, subtitle: orgName.get(d.organizationId) ?? "", href: `/d/${d.id}` })),
    ...resources.items.map((r) => ({
      kind: "resource",
      id: r.id,
      title: r.displayName,
      subtitle: [r.type, r.organizationId ? orgName.get(r.organizationId) : "Unassigned", r.url].filter(Boolean).join(" · "),
      href: `/r/${r.id}`,
    })),
  ];
  return Response.json({ hits });
}
