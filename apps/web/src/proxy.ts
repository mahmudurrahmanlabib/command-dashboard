import { NextResponse } from "next/server";
import { BASE_SECURITY_HEADERS, contentSecurityPolicy, embedFrameAncestors } from "@/lib/security-headers";

/**
 * Embedded dashboards (/embed/<token>): the usual security headers, except that
 * framing is allowed from COMMAND_EMBED_ORIGINS, read at runtime so a prebuilt
 * image can be configured. next.config.ts leaves /embed/ out of its own headers.
 */
export function proxy() {
  const res = NextResponse.next();
  for (const h of BASE_SECURITY_HEADERS) res.headers.set(h.key, h.value);
  res.headers.set("Referrer-Policy", "no-referrer");
  res.headers.set("Content-Security-Policy", contentSecurityPolicy(embedFrameAncestors()));
  return res;
}

export const config = { matcher: ["/embed/:path*"] };
