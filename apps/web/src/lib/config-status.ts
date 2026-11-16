import type { ConfigSyncResult } from "@command/core";

/** What happened the last time the server applied command.yaml. Kept on globalThis so every bundle sees the same value. */
export type ConfigStatus =
  | { state: "applied"; file: string; at: string; result: ConfigSyncResult }
  | { state: "missing"; searched: string[] }
  | { state: "invalid"; file: string; message: string };

const g = globalThis as { __commandConfigStatus?: ConfigStatus };

export function configStatus(): ConfigStatus | undefined {
  return g.__commandConfigStatus;
}

export function setConfigStatus(status: ConfigStatus) {
  g.__commandConfigStatus = status;
}
