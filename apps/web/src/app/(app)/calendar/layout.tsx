import Link from "next/link";
import { Crumbs, PageBody, PageHeader, PageTitle } from "@/components/cmd/primitives";
import { OrgScope } from "@/components/shell/org-scope";
import { TopBar } from "@/components/shell/top-bar";
import { getShellData } from "@/lib/shell-data";

/** The Calendar pages, unless the viewer switched Calendar off (Settings → Features). */
export default async function CalendarLayout({ children }: { children: React.ReactNode }) {
  const { features } = await getShellData();
  if (features.features.calendar) return children;
  return (
    <>
      <OrgScope orgId={null} />
      <TopBar>
        <Crumbs items={[{ label: "General" }, { label: "Calendar" }]} />
      </TopBar>
      <PageHeader>
        <PageTitle>Calendar</PageTitle>
      </PageHeader>
      <PageBody>
        <div className="card p-10 text-center">
          <p className="disp m-0 text-xl" style={{ fontWeight: 500 }}>Calendar is switched off</p>
          <p className="m-0 mt-1" style={{ color: "var(--muted)" }}>
            Turn it on in <Link className="lnk" href="/settings#features">Settings → Features</Link> to see your meetings here.
          </p>
        </div>
      </PageBody>
    </>
  );
}
