"use server";
/**
 * Server actions for integrations, metrics, businesses and calendars. Each
 * resolves the signed-in person and calls @command/core, which authorizes.
 */
import { revalidatePath } from "next/cache";
import {
  CommandError,
  cancelCalendarEvent,
  createCalendarEvent,
  createDashboardShare,
  listDashboardShares,
  revokeDashboardShare,
  deleteManualMetricPoint,
  oauthRedirectUri,
  recordManualMetric,
  setEventContext,
  startIntegrationOAuth,
  syncConnectionNow,
  testConnection,
  updateBusinessProfile,
  updateCalendarEvent,
  updateCalendarSettings,
  type DashboardShareView,
  type SyncOutcome,
} from "@command/core";
import { env } from "@/lib/env";
import { requireContext } from "@/lib/session";

type Result<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

async function run<T>(fn: (c: Awaited<ReturnType<typeof requireContext>>) => Promise<T>, paths: string[] = ["/"]): Promise<Result<T>> {
  try {
    const data = await fn(await requireContext());
    for (const p of paths) revalidatePath(p, "layout");
    return { ok: true, data };
  } catch (e) {
    if (e instanceof CommandError) return { ok: false, error: e.message };
    const issue = (e as { issues?: { path?: PropertyKey[]; message?: string }[] })?.issues?.[0];
    if (issue?.message) return { ok: false, error: issue.path?.length ? `${issue.path.map(String).join(".")}: ${issue.message}` : issue.message };
    console.error(e);
    return { ok: false, error: "Something went wrong. Check the server logs." };
  }
}

/* Connections ------------------------------------------------------------------- */

export async function syncNowAction(connectionId: string): Promise<Result<SyncOutcome>> {
  return run(({ db, ctx }) => syncConnectionNow(db, ctx, connectionId));
}

export async function testConnectionAction(connectionId: string) {
  return run(({ db, ctx }) => testConnection(db, ctx, connectionId), []);
}

export async function startOAuthAction(input: { provider: string; organizationId: string | null; productId?: string | null; name?: string; connectionId?: string }) {
  return run(({ db, ctx }) => startIntegrationOAuth(db, ctx, { ...input, redirectUri: oauthRedirectUri(env.publicUrl) }), []);
}

/* Metrics and businesses --------------------------------------------------------------- */

export async function recordMetricAction(input: Parameters<typeof recordManualMetric>[2]) {
  return run(({ db, ctx }) => recordManualMetric(db, ctx, input));
}

export async function deleteMetricPointAction(seriesId: string, day: string) {
  return run(({ db, ctx }) => deleteManualMetricPoint(db, ctx, { seriesId, day }));
}

export async function updateBusinessProfileAction(organizationId: string, input: Parameters<typeof updateBusinessProfile>[3]) {
  return run(({ db, ctx }) => updateBusinessProfile(db, ctx, organizationId, input));
}

/* Calendars ------------------------------------------------------------------------- */

export async function createEventAction(calendarId: string, input: Parameters<typeof createCalendarEvent>[3]) {
  return run(({ db, ctx }) => createCalendarEvent(db, ctx, calendarId, input), ["/calendar"]);
}

export async function updateEventAction(eventId: string, input: Parameters<typeof updateCalendarEvent>[3]) {
  return run(({ db, ctx }) => updateCalendarEvent(db, ctx, eventId, input), ["/calendar"]);
}

export async function cancelEventAction(eventId: string, reason?: string) {
  return run(({ db, ctx }) => cancelCalendarEvent(db, ctx, eventId, reason), ["/calendar"]);
}

export async function calendarSettingsAction(calendarId: string, input: Parameters<typeof updateCalendarSettings>[3]) {
  return run(({ db, ctx }) => updateCalendarSettings(db, ctx, calendarId, input), ["/calendar"]);
}

export async function tagEventAction(eventId: string, input: Parameters<typeof setEventContext>[3]) {
  return run(({ db, ctx }) => setEventContext(db, ctx, eventId, input), ["/calendar"]);
}

/* Dashboard share links --------------------------------------------------------------- */

export async function listSharesAction(dashboardId: string): Promise<Result<DashboardShareView[]>> {
  return run(({ db, ctx }) => listDashboardShares(db, ctx, dashboardId), []);
}

/** Returns the link once. Only its hash is stored, so it can't be shown again. */
export async function createShareAction(input: Parameters<typeof createDashboardShare>[2]): Promise<Result<{ id: string; url: string; embedUrl: string | null }>> {
  return run(async ({ db, ctx }) => {
    const { id, token } = await createDashboardShare(db, ctx, input);
    const base = env.publicUrl.replace(/\/$/, "");
    return { id, url: `${base}/share/${token}`, embedUrl: input.allowEmbed ? `${base}/embed/${token}` : null };
  }, []);
}

export async function revokeShareAction(shareId: string) {
  return run(({ db, ctx }) => revokeDashboardShare(db, ctx, shareId), []);
}
