/**
 * Response security headers, shared by next.config.ts (every page) and
 * src/proxy.ts (embeds, whose framing policy is read at runtime).
 */
export function contentSecurityPolicy(frameAncestors: string, dev = process.env.NODE_ENV === "development"): string {
  return [
    "default-src 'self'",
    // Next.js inlines its bootstrap scripts; dev mode also needs eval.
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self'",
    `frame-ancestors ${frameAncestors}`,
    "form-action 'self' https: http://localhost:* http://127.0.0.1:*",
    "base-uri 'self'",
    "object-src 'none'",
  ].join("; ");
}

export const BASE_SECURITY_HEADERS: { key: string; value: string }[] = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const ORIGIN = /^https?:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/i;

/**
 * Who may frame /embed pages: Command itself plus the origins in
 * COMMAND_EMBED_ORIGINS (space or comma separated, e.g.
 * "https://intranet.example.com https://*.example.org"). Anything that isn't a
 * plain origin is ignored, so a typo can't open framing to everyone.
 */
export function embedFrameAncestors(raw = process.env.COMMAND_EMBED_ORIGINS ?? ""): string {
  const origins = raw
    .split(/[\s,]+/)
    .map((o) => o.trim().replace(/\/$/, ""))
    .filter((o) => ORIGIN.test(o));
  return ["'self'", ...new Set(origins)].join(" ");
}
