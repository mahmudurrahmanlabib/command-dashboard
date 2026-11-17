"use client";
/**
 * The organization the viewer is "in": it drives the sidebar's org switcher
 * and its counts, and filters the Dashboards / Products / Resources / Rules /
 * Connections lists. Pages declare it with <OrgScope orgId=… />; Home, the
 * Unassigned inbox and Review declare null ("all organizations").
 * It is kept in a cookie so list pages can filter on the server.
 */
import { createContext, useContext, useEffect, useState } from "react";
import { ORG_COOKIE } from "@/lib/ui-prefs";

type Ctx = { orgId: string | null; setOrgId: (id: string | null) => void };
const OrgContext = createContext<Ctx>({ orgId: null, setOrgId: () => {} });

export function writeOrgCookie(id: string | null) {
  document.cookie = id
    ? `${ORG_COOKIE}=${encodeURIComponent(id)}; path=/; max-age=31536000; samesite=lax`
    : `${ORG_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

export function OrgScopeProvider({ initialOrgId, children }: { initialOrgId: string | null; children: React.ReactNode }) {
  const [orgId, setOrgId] = useState(initialOrgId);
  return <OrgContext.Provider value={{ orgId, setOrgId }}>{children}</OrgContext.Provider>;
}

export function useOrgScope() {
  return useContext(OrgContext);
}

/** Declares the current organization for this page. Renders nothing. */
export function OrgScope({ orgId }: { orgId: string | null }) {
  const { setOrgId } = useOrgScope();
  useEffect(() => {
    setOrgId(orgId);
    writeOrgCookie(orgId);
  }, [orgId, setOrgId]);
  return null;
}
