import { customAlphabet } from "nanoid";

const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz";
const random = customAlphabet(alphabet, 16);

/**
 * Prefixed, immutable identifiers. The prefix makes IDs self-describing for
 * humans and AI clients ("res_…" is a resource, "dsh_…" a dashboard), which
 * cuts down on cross-type mix-ups in tool calls.
 */
export const ID_PREFIXES = {
  user: "usr",
  account: "acc",
  organization: "org",
  member: "mem",
  workspace: "wsp",
  product: "prd",
  resource: "res",
  connection: "con",
  dashboard: "dsh",
  dashboardVersion: "dsv",
  section: "sec",
  widget: "wid",
  changeSet: "chg",
  rule: "rul",
  audit: "aud",
  uptimeCheck: "chk",
  incident: "inc",
  media: "med",
  metricSeries: "mts",
  activity: "act",
  calendar: "cal",
  calendarEvent: "cev",
  aiModel: "aim",
  oauthState: "oas",
  dashboardShare: "shr",
  contentItem: "cnt",
  contentPost: "cpo",
  contentVersion: "cvr",
} as const;

export type IdKind = keyof typeof ID_PREFIXES;

export function newId(kind: IdKind): string {
  return `${ID_PREFIXES[kind]}_${random()}`;
}
