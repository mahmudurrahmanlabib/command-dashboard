import "server-only";
import { cookies } from "next/headers";
import { isValidTimeZone } from "@command/core";
import { TZ_COOKIE } from "@/lib/ui-prefs";

/** The viewer's time zone, from the cookie their browser sets (components/shell/timezone-cookie.tsx). */
export async function getViewerTimeZone(): Promise<string> {
  const raw = (await cookies()).get(TZ_COOKIE)?.value;
  const tz = raw ? decodeURIComponent(raw) : "";
  return isValidTimeZone(tz) ? tz : "UTC";
}
