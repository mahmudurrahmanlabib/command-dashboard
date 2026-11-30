"use client";
/**
 * The organization you're in: chosen in the top bar's picker, or by opening
 * something that belongs to one (its home, a product, a resource). It's where
 * "Home" leads, and what the picker shows. It filters nothing: each page shows
 * one organization's things because that's what the page is about.
 * Remembered in a cookie so Home still leads there after Calendar or Settings.
 */
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { ORG_COOKIE } from "@/lib/ui-prefs";

type Ctx = { orgId: string | null; setOrgId: (id: string | null, remember?: boolean) => void };
const OrgContext = createContext<Ctx>({ orgId: null, setOrgId: () => {} });

function writeOrgCookie(id: string | null) {
  document.cookie = id
    ? `${ORG_COOKIE}=${encodeURIComponent(id)}; path=/; max-age=31536000; samesite=lax`
    : `${ORG_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

export function OrgScopeProvider({ initialOrgId, children }: { initialOrgId: string | null; children: React.ReactNode }) {
  const [orgId, setState] = useState(initialOrgId);
  const setOrgId = useCallback((id: string | null, remember = true) => {
    setState(id);
    if (remember) writeOrgCookie(id);
  }, []);
  return <OrgContext.Provider value={{ orgId, setOrgId }}>{children}</OrgContext.Provider>;
}

export function useOrgScope() {
  return useContext(OrgContext);
}

/**
 * Declares that this page is inside an organization (or, with null, about
 * everything: the all-organizations Home). Pages that belong to no
 * organization (Calendar, AI, Settings…) don't declare it and leave it as is.
 */
export function OrgScope({ orgId }: { orgId: string | null }) {
  const { setOrgId } = useOrgScope();
  useEffect(() => {
    setOrgId(orgId);
  }, [orgId, setOrgId]);
  return null;
}
