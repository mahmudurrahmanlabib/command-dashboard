"use client";
/**
 * The organization the current page is about. It only labels the sidebar's
 * organization switcher; it filters nothing. Lists filter by organization
 * through `?org=` in their address, shown on the page (see lib/org-filter).
 * Pages declare it with <OrgScope orgId=… />; pages about everything declare null.
 */
import { createContext, useContext, useEffect, useState } from "react";

type Ctx = { orgId: string | null; setOrgId: (id: string | null) => void };
const OrgContext = createContext<Ctx>({ orgId: null, setOrgId: () => {} });

export function OrgScopeProvider({ initialOrgId, children }: { initialOrgId: string | null; children: React.ReactNode }) {
  const [orgId, setOrgId] = useState(initialOrgId);
  return <OrgContext.Provider value={{ orgId, setOrgId }}>{children}</OrgContext.Provider>;
}

export function useOrgScope() {
  return useContext(OrgContext);
}

/** Declares the organization this page is about. Renders nothing. */
export function OrgScope({ orgId }: { orgId: string | null }) {
  const { setOrgId } = useOrgScope();
  useEffect(() => {
    setOrgId(orgId);
  }, [orgId, setOrgId]);
  return null;
}
