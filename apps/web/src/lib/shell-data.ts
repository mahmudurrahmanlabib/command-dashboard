import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import { getIssues, getNavSummary, listOrganizations } from "@command/core";
import { ORG_COOKIE } from "@/lib/ui-prefs";
import { requireContext } from "@/lib/session";

/**
 * Everything the app shell needs, loaded once per request (React cache), so
 * the layout, the top bar and pages can all call it without repeating queries.
 */
export const getShellData = cache(async () => {
  const { ctx, db, session } = await requireContext();
  const [orgs, summary, issues] = await Promise.all([
    listOrganizations(db, ctx),
    getNavSummary(db, ctx),
    getIssues(db, ctx, {}, { days: 7 }),
  ]);
  return { ctx, db, session, orgs, summary, issues };
});

/**
 * The organization the viewer is working in (cookie), if they can still see it.
 * List pages use it as their default filter.
 */
export const getCurrentOrgId = cache(async (): Promise<string | null> => {
  const raw = (await cookies()).get(ORG_COOKIE)?.value;
  if (!raw) return null;
  const { orgs } = await getShellData();
  const id = decodeURIComponent(raw);
  return orgs.some((o) => o.id === id) ? id : null;
});
