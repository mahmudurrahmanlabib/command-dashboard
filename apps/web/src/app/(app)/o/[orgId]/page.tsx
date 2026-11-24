import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PersonalMark } from "@/components/shell/personal-mark";
import { getPendingByOrg, listDashboardSummaries, listOrgMembers, listPeople, listProducts, searchResources, type OrgRole } from "@command/core";
import { AddMemberButton, EditOrganizationButton, MemberControls } from "@/components/admin/manage";
import { Chip, NotchArrow, PageBody, PageHeader, SectionHead, Stat } from "@/components/cmd/primitives";
import { DashboardCard } from "@/components/dashboard/dashboard-card";
import { PendingBanner } from "@/components/dashboard/pending-banner";
import { TYPE_LABEL, TypeIcon, hostOf, safeHref } from "@/components/dashboard/resource-type";
import { AddResourceButton, CreateDashboardButton, CreateProductButton } from "@/components/forms/org-forms";
import { LogoButton } from "@/components/logo-editor";
import { OrgScope } from "@/components/shell/org-scope";
import { TodayStrip } from "@/components/shell/today-strip";
import { TopBar } from "@/components/shell/top-bar";
import { iconSearchEnabled } from "@/lib/icon-search";
import { getShellData } from "@/lib/shell-data";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const ROLE_LABEL: Record<string, string> = { owner: "Owner", admin: "Admin", editor: "Editor", member: "Member", viewer: "Viewer" };

/**
 * An organization. With dashboards, it opens the first one (that's the
 * organization's home in the design); `?view=overview` always shows this
 * overview: dashboards, products, resources and members, with the forms to
 * create them.
 */
export default async function OrgPage({ params, searchParams }: { params: Promise<{ orgId: string }>; searchParams: Promise<{ view?: string }> }) {
  const [{ orgId }, { view }] = await Promise.all([params, searchParams]);
  const { ctx, db, session, orgs, summary } = await getShellData();
  const org = orgs.find((o) => o.id === orgId);
  if (!org) notFound();

  const dashboards = await listDashboardSummaries(db, ctx, orgId);
  if (view !== "overview" && dashboards.length) redirect(`/d/${dashboards[0]!.id}`);

  const canOrganize = ctx.can("resource:organize", orgId);
  const canEditDashboards = ctx.can("dashboard:write", orgId);
  // Personal spaces have no members to manage and keep their name.
  const canManageMembers = !org.personal && ctx.can("member:manage", orgId);
  const canUpdateOrg = !org.personal && ctx.can("org:update", orgId);
  const viewerIsOwner = org.role === "owner";
  const [products, resources, members, pendingAll, people] = await Promise.all([
    listProducts(db, ctx, orgId),
    searchResources(db, ctx, { organizationId: orgId, limit: 200 }),
    listOrgMembers(db, ctx, orgId),
    getPendingByOrg(db, ctx),
    canManageMembers ? listPeople(db, ctx) : Promise.resolve([]),
  ]);
  const pending = pendingAll[orgId];
  const productNames = Object.fromEntries(products.map((p) => [p.id, p.name]));
  const counts = summary.orgs[orgId] ?? { resources: resources.total, products: products.length, rules: 0, dashboards: dashboards.length, connections: 0 };
  const anyPending = !!pending?.proposals.length;
  const badge = (n: number) => (n > 0 ? { badge: `+${n}`, tone: "hot" as const } : { badge: anyPending ? "±0" : undefined, tone: "default" as const });
  const iconSearch = iconSearchEnabled();

  return (
    <>
      <OrgScope orgId={orgId} />
      <TopBar>
        <TodayStrip organizationId={orgId} />
      </TopBar>
      <PageHeader
        stats={
          <>
            <Stat value={counts.resources} {...badge(pending?.newResources ?? 0)} label="Resources" />
            <Stat value={counts.products} {...badge(pending?.products ?? 0)} label="Products" />
            <Stat value={counts.rules} {...badge(pending?.rules ?? 0)} label="Rules" />
          </>
        }
      >
        <LogoButton
          target={{ kind: "organization", id: orgId }}
          name={org.name}
          logo={org.logo}
          canEdit={ctx.can("org:update", orgId)}
          iconSearch={iconSearch}
          size={60}
          placeholder={org.personal ? <PersonalMark size={60} /> : undefined}
        />
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="disp m-0 truncate" style={{ fontSize: 28, fontWeight: 600, lineHeight: 1.1 }}>{org.name}</h1>
          <span className="text-[13px]" style={{ color: "var(--muted)" }}>
            {org.personal
              ? `Your own space. Only you can see it · ${plural(dashboards.length, "dashboard")}`
              : `${ROLE_LABEL[org.role] ?? org.role} · ${plural(members.length, "member")} · ${plural(dashboards.length, "dashboard")}`}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {canEditDashboards && <CreateDashboardButton organizationId={orgId} organizationName={org.name} style={dashboards.length ? "sm" : "solid"} />}
          {canOrganize && <CreateProductButton organizationId={orgId} style="sm" />}
          {canOrganize && <AddResourceButton organizationId={orgId} products={products} style="sm" />}
          {canUpdateOrg && <EditOrganizationButton org={{ id: orgId, name: org.name, slug: org.slug }} size="sm" />}
        </div>
      </PageHeader>

      <PageBody>
        {pending && <PendingBanner pending={pending} orgName={org.name} productIds={new Set(products.map((p) => p.id))} />}

        <section aria-labelledby="sec-dash" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <SectionHead id="sec-dash" count={dashboards.length || undefined}>Dashboards</SectionHead>
          </div>
          <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))" }}>
            {dashboards.map((d) => <DashboardCard key={d.id} d={d} org={org} you={session.user.id} />)}
            {dashboards.length === 0 && (
              <div className="flex flex-col items-start justify-center gap-3 p-6" style={{ minHeight: 196, borderRadius: 22, border: "1.5px dashed var(--line2)", gridColumn: "1 / -1" }}>
                <span className="disp" style={{ fontSize: 20, fontWeight: 500 }}>No dashboards yet</span>
                <span className="text-[13px]" style={{ color: "var(--muted)" }}>
                  {canEditDashboards
                    ? "Start from a template built from this organization's catalog: health charts, then a section per product. Or ask your AI to design one."
                    : "Someone who can edit dashboards here can create one."}
                </span>
                {canEditDashboards && <CreateDashboardButton organizationId={orgId} organizationName={org.name} style="solid" label="Create from a template" />}
              </div>
            )}
          </div>
        </section>

        <section aria-labelledby="sec-products" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <SectionHead id="sec-products" count={products.length || undefined}>Products</SectionHead>
          </div>
          {products.length ? (
            <div className="g12">
              {products.map((p) => {
                const items = resources.items.filter((r) => r.productId === p.id);
                const proposed = (pending?.resources ?? []).filter((r) => r.productId === p.id && r.currentProductId !== p.id);
                return (
                  <article key={p.id} className="nc flex flex-col gap-[18px] p-5" style={{ gridColumn: "span 6" }} aria-labelledby={`p-${p.id}`}>
                    <NotchArrow href={`/p/${p.id}`} label={`Open ${p.name}`} />
                    <LogoButton target={{ kind: "product", id: p.id }} name={p.name} logo={p.logo} canEdit={canOrganize} iconSearch={iconSearch} size={52} />
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <h3 id={`p-${p.id}`} className="disp m-0 truncate" style={{ fontSize: 25, fontWeight: 500 }}>
                        <Link href={`/p/${p.id}`} className="hover:underline">{p.name}</Link>
                      </h3>
                      <span className="line-clamp-2" style={{ color: "var(--muted)" }}>{p.description || `Product at ${org.name}`}</span>
                    </div>
                    <div className="mt-auto flex flex-col gap-2">
                      <span className="lbl">Resources</span>
                      <span className="flex flex-wrap gap-1.5">
                        {items.slice(0, 5).map((r) => <Link key={r.id} href={`/r/${r.id}`} className="chip hover:text-[var(--text)]">{r.displayName}</Link>)}
                        {items.length > 5 && <Chip>+{items.length - 5} more</Chip>}
                        {proposed.map((r) => (
                          <Link key={`${r.changeSetId}-${r.resourceId ?? r.displayName}`} href={r.reviewPath} className="chip hot" style={{ border: "1px dashed var(--orange-line)" }}>+ {r.displayName}</Link>
                        ))}
                        {items.length === 0 && proposed.length === 0 && <Chip>None yet</Chip>}
                      </span>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <p className="m-0 p-6 text-center" style={{ borderRadius: 22, border: "1.5px dashed var(--line2)", color: "var(--muted)" }}>
              No products yet. Products group the domains, apps and servers behind one thing you build.
            </p>
          )}
        </section>

        <section aria-labelledby="sec-res" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <SectionHead id="sec-res" count={resources.total || undefined}>Resources</SectionHead>
          </div>
          {resources.items.length ? (
            <div className="card overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr><th scope="col">Name</th><th scope="col">Type</th><th scope="col">Product</th><th scope="col" className="hidden md:table-cell">Address</th></tr>
                </thead>
                <tbody>
                  {resources.items.map((r) => {
                    const href = safeHref(r.url);
                    return (
                      <tr key={r.id}>
                        <td>
                          <span className="flex min-w-0 items-center gap-3">
                            <span className="ri"><TypeIcon type={r.type} /></span>
                            <Link href={`/r/${r.id}`} className="truncate font-medium hover:underline">{r.displayName}</Link>
                            {r.status === "missing" && <Chip tone="warn" size="xs">Missing</Chip>}
                          </span>
                        </td>
                        <td style={{ color: "var(--muted)" }}>{TYPE_LABEL[r.type] ?? r.type}</td>
                        <td>{r.productId ? <Link href={`/p/${r.productId}`} className="hover:underline">{productNames[r.productId]}</Link> : <span style={{ color: "var(--faint)" }}>None</span>}</td>
                        <td className="mono hidden max-w-[280px] truncate md:table-cell" style={{ color: "var(--faint)" }}>{href ? hostOf(href) : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="m-0 p-6 text-center" style={{ borderRadius: 22, border: "1.5px dashed var(--line2)", color: "var(--muted)" }}>
              No resources yet. Add one, or connect your AI to organize what your connections discover.
            </p>
          )}
        </section>

        {!org.personal && (
        <section aria-labelledby="sec-members" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <SectionHead id="sec-members" count={members.length}>Members</SectionHead>
            <span className="text-[13px]" style={{ color: "var(--muted)" }}>{canManageMembers ? "Manage here or in command.yaml" : "Owners and admins manage members"}</span>
            {canManageMembers && (
              <span className="ml-auto">
                <AddMemberButton
                  orgId={orgId}
                  orgName={org.name}
                  viewerIsOwner={viewerIsOwner}
                  people={people.filter((p) => !p.blocked && !members.some((m) => m.userId === p.userId))}
                />
              </span>
            )}
          </div>
          <ul className="card m-0 list-none p-0">
            {members.map((m, i) => (
              <li key={m.id} className="flex items-center gap-3 px-[18px] py-3" style={i ? { borderTop: "1px solid var(--line)" } : undefined}>
                <span className="grid size-9 flex-none place-items-center rounded-full text-[13px] font-semibold" style={{ background: "var(--card2)" }} aria-hidden="true">
                  {m.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium">{m.name}{m.userId === session.user.id ? " (you)" : ""}</span>
                  <span className="mono truncate" style={{ color: "var(--faint)" }}>{m.username}</span>
                </span>
                {canManageMembers ? (
                  <MemberControls orgId={orgId} userId={m.userId} name={m.name} role={m.role as OrgRole} viewerIsOwner={viewerIsOwner} />
                ) : (
                  <Chip>{ROLE_LABEL[m.role] ?? m.role}</Chip>
                )}
              </li>
            ))}
          </ul>
        </section>
        )}
      </PageBody>
    </>
  );
}
