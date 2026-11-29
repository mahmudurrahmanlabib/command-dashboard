import { CustomizeProvider } from "@/components/shell/customize";
import { OrgScopeProvider } from "@/components/shell/org-scope";
import { SearchDialog } from "@/components/shell/search-dialog";
import { Sidebar, type SidebarProps } from "@/components/shell/sidebar";

/**
 * The page frame from the design: the sidebar (or rail) on the left, the page
 * on the right. Pages render their own <TopBar> first, then their content.
 */
export function AppShell({ sidebar, initialOrgId, children }: { sidebar: SidebarProps; initialOrgId: string | null; children: React.ReactNode }) {
  return (
    <OrgScopeProvider initialOrgId={initialOrgId}>
      <div className="flex min-h-dvh items-start">
        <Sidebar {...sidebar} />
        <main className="flex min-w-0 flex-1 flex-col pb-12 pl-0 pr-0 pt-3.5 md:pr-3.5">
          <CustomizeProvider>{children}</CustomizeProvider>
        </main>
      </div>
      <SearchDialog />
    </OrgScopeProvider>
  );
}
