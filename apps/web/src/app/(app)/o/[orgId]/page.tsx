import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { LayoutDashboardIcon } from "lucide-react";
import { listDashboards, listOrganizations, listProducts, searchResources } from "@command/core";
import { schema } from "@command/db";
import { AddResourceButton, CreateDashboardButton, CreateProductButton, InviteMemberButton } from "@/components/forms/org-forms";
import { ResourceList } from "@/components/resource-row";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { env } from "@/lib/env";
import { requireContext } from "@/lib/session";

export default async function OrgPage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const { ctx, db } = await requireContext();
  const org = (await listOrganizations(db, ctx)).find((o) => o.id === orgId);
  if (!org) notFound();

  const canOrganize = ctx.can("resource:organize", orgId);
  const canEdit = ctx.can("dashboard:write", orgId);
  const canManage = ctx.can("member:manage", orgId);
  const [products, dashboards, resources, members, invitations] = await Promise.all([
    listProducts(db, ctx, orgId),
    listDashboards(db, ctx, orgId),
    searchResources(db, ctx, { organizationId: orgId, limit: 200 }),
    db
      .select({ id: schema.member.id, role: schema.member.role, name: schema.user.name, email: schema.user.email })
      .from(schema.member)
      .innerJoin(schema.user, eq(schema.user.id, schema.member.userId))
      .where(eq(schema.member.organizationId, orgId)),
    canManage
      ? db
          .select({ id: schema.invitation.id, email: schema.invitation.email, role: schema.invitation.role, expiresAt: schema.invitation.expiresAt })
          .from(schema.invitation)
          .where(and(eq(schema.invitation.organizationId, orgId), eq(schema.invitation.status, "pending")))
      : Promise.resolve([]),
  ]);
  const productNames = Object.fromEntries(products.map((p) => [p.id, p.name]));

  return (
    <div className="grid gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">Organization</p>
          <h1 className="text-2xl font-semibold tracking-tight">{org.name}</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          {canOrganize && <CreateProductButton organizationId={orgId} />}
          {canEdit && <CreateDashboardButton organizationId={orgId} />}
          {canOrganize && <AddResourceButton organizationId={orgId} products={products} />}
        </div>
      </header>

      <Tabs defaultValue="overview">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="resources">Resources <span className="text-muted-foreground">{resources.total}</span></TabsTrigger>
          <TabsTrigger value="members">Members <span className="text-muted-foreground">{members.length}</span></TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-6 grid gap-8">
          <section className="grid gap-3">
            <h2 className="text-sm font-medium text-muted-foreground">Dashboards</h2>
            {dashboards.length ? (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {dashboards.map((d) => (
                  <Link key={d.id} href={`/d/${d.id}`} className="flex items-center gap-3 rounded-xl border bg-card p-4 hover:border-foreground/30">
                    <LayoutDashboardIcon className="size-5 text-muted-foreground" />
                    <div>
                      <div className="font-medium">{d.title}</div>
                      <div className="text-xs text-muted-foreground">Revision {d.revision}</div>
                    </div>
                  </Link>
                ))}
              </div>
            ) : (
              <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
                This organization has no dashboards yet. {canEdit ? "Create one from a template, or ask your AI to design one." : ""}
              </p>
            )}
          </section>
          <section className="grid gap-3">
            <h2 className="text-sm font-medium text-muted-foreground">Products</h2>
            {products.length ? (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {products.map((p) => (
                  <Link key={p.id} href={`/p/${p.id}`} className="rounded-xl border bg-card p-4 hover:border-foreground/30">
                    <div className="font-medium">{p.name}</div>
                    <div className="mt-1 line-clamp-2 text-xs text-muted-foreground">{p.description || `${p.resourceCount} resources`}</div>
                  </Link>
                ))}
              </div>
            ) : (
              <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No products yet. Products group the domains, apps and servers behind one thing you build.</p>
            )}
          </section>
        </TabsContent>

        <TabsContent value="resources" className="mt-6">
          <ResourceList resources={resources.items} productNames={productNames} orgNames={{ [orgId]: org.name }} empty="No resources yet. Add one, or connect your AI to organize what your connectors discover." />
        </TabsContent>

        <TabsContent value="members" className="mt-6 grid gap-4">
          {canManage && <div><InviteMemberButton organizationId={orgId} publicUrl={env.publicUrl} /></div>}
          <ul className="divide-y rounded-xl border bg-card">
            {members.map((m) => (
              <li key={m.id} className="flex items-center gap-3 px-4 py-3 text-sm">
                <span className="grid size-8 place-items-center rounded-full bg-muted text-xs font-medium">{m.name.slice(0, 1).toUpperCase()}</span>
                <div className="min-w-0 flex-1"><div className="font-medium">{m.name}</div><div className="truncate text-xs text-muted-foreground">{m.email}</div></div>
                <Badge variant="secondary" className="capitalize">{m.role}</Badge>
              </li>
            ))}
            {invitations.map((i) => (
              <li key={i.id} className="flex items-center gap-3 px-4 py-3 text-sm text-muted-foreground">
                <span className="grid size-8 place-items-center rounded-full border border-dashed text-xs">?</span>
                <div className="min-w-0 flex-1"><div>{i.email}</div><div className="text-xs">Invited · expires {i.expiresAt.toLocaleDateString()}</div></div>
                <Badge variant="outline" className="capitalize">{i.role}</Badge>
              </li>
            ))}
          </ul>
        </TabsContent>
      </Tabs>
    </div>
  );
}
