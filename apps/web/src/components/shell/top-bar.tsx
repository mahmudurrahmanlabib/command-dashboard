import { listProducts } from "@command/core";
import { ago } from "@/components/cmd/primitives";
import type { AddTarget } from "@/components/forms/org-forms";
import { CustomizeMenu } from "@/components/shell/customize";
import { OrgPicker } from "@/components/shell/org-picker";
import { AccountMenu, NotificationsButton, type Notice } from "@/components/shell/top-bar-actions";
import { getShellData } from "@/lib/shell-data";

/**
 * The row above every page: the organization picker and page-specific content
 * on the left (a breadcrumb, the date, or the Today strip), notifications and
 * the account menu on the right.
 */
export async function TopBar({ children }: { children?: React.ReactNode }) {
  const { ctx, db, session, orgs, summary, issues } = await getShellData();
  // Where "Add resource" can put things: organizations where you may organize, Personal first.
  const organizable = orgs.filter((o) => ctx.can("resource:organize", o.id));
  const products = organizable.length ? await listProducts(db, ctx) : [];
  const addTargets: AddTarget[] = organizable.map((o) => ({
    id: o.id,
    name: o.name,
    personal: o.personal,
    products: products.filter((p) => p.organizationId === o.id).map((p) => ({ id: p.id, name: p.name })),
  }));
  // Only people who can change something get the Edit button.
  const canCustomize = ["org:update", "resource:organize", "dashboard:write"].some((p) => ctx.orgIdsWith(p as Parameters<typeof ctx.orgIdsWith>[0]).length > 0);
  const notices: Notice[] = [
    ...summary.pending.slice(0, 5).map<Notice>((p) => ({
      kind: "proposal",
      id: p.id,
      title: `${p.clientName ?? "You"} proposed ${p.changes} change${p.changes === 1 ? "" : "s"}`,
      detail: `${p.title} · ${ago(p.createdAt)}`,
      href: p.reviewPath,
      client: p.clientName,
    })),
    ...issues.open.slice(0, 5).map<Notice>((i) => ({
      kind: "issue",
      id: i.id,
      title: i.title,
      detail: `${i.resourceName} · ${ago(i.startedAt)}`,
      href: `/r/${i.resourceId}`,
      severity: i.severity,
    })),
  ];
  const u = session.user as { name: string; email: string; username?: string | null; displayUsername?: string | null; role?: string | null };
  return (
    <div className="flex flex-wrap items-center gap-3 pl-14 pr-[14px] pt-1.5 md:pl-[14px]">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <OrgPicker orgs={orgs.map((o) => ({ id: o.id, name: o.name, logo: o.logo, role: o.role, personal: o.personal }))} />
        {children}
      </div>
      <div className="ml-auto flex items-center gap-2.5">
        {canCustomize && <CustomizeMenu addTargets={addTargets} />}
        <NotificationsButton notices={notices} />
        <AccountMenu user={{ name: u.name, email: u.email, username: u.displayUsername ?? u.username ?? null, isInstanceAdmin: u.role === "admin" }} />
      </div>
    </div>
  );
}

/** "Tue 10 Nov · 10:42", for the Home top bar. */
export function TodayDate() {
  const now = new Date();
  const date = now.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  const time = now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return <span style={{ color: "var(--muted)" }}>{`${date} · ${time}`}</span>;
}
