/** Next.js runs this once when the server starts: apply command.yaml, then start syncing connections. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const [{ applyConfigOnStartup }, { getDb }] = await Promise.all([import("./lib/config"), import("@command/db")]);
  await applyConfigOnStartup(getDb());
  // Never during `next build` (no database there) or tests; COMMAND_SYNC_ENABLED=false turns it off.
  if (process.env.NEXT_PHASE === "phase-production-build" || process.env.NODE_ENV === "test") return;
  if (process.env.COMMAND_SYNC_ENABLED === "false") {
    console.log("[command] Scheduled sync is off (COMMAND_SYNC_ENABLED=false). Sync now still works.");
    return;
  }
  const { startSyncScheduler } = await import("@command/core");
  startSyncScheduler(getDb());
  console.log("[command] Scheduled sync is on: each connection syncs at its own interval.");
}
