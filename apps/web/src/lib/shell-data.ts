import "server-only";
import { cache } from "react";
import { getIssues, getMyFeatures, getNavSummary, listOrganizations } from "@command/core";
import { requireContext } from "@/lib/session";

/**
 * Everything the app shell needs, loaded once per request (React cache), so
 * the layout, the top bar and pages can all call it without repeating queries.
 */
export const getShellData = cache(async () => {
  const { ctx, db, session } = await requireContext();
  const [orgs, summary, issues, features] = await Promise.all([
    listOrganizations(db, ctx),
    getNavSummary(db, ctx),
    getIssues(db, ctx, {}, { days: 7 }),
    getMyFeatures(db, ctx),
  ]);
  return { ctx, db, session, orgs, summary, issues, features };
});

/**
 * The organization a list is filtered to: `?org=` in its address, if the
 * viewer can see it. Nothing else filters a list, so what you see is what the
 * address says, and the page shows it.
 */
export async function getOrgFilter(params: Record<string, string | string[] | undefined>): Promise<string | null> {
  const raw = params.org;
  const id = (Array.isArray(raw) ? raw[0] : raw)?.trim();
  if (!id) return null;
  const { orgs } = await getShellData();
  return orgs.some((o) => o.id === id) ? id : null;
}
