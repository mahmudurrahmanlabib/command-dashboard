import type { NextConfig } from "next";
import path from "node:path";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      // Next.js inlines its bootstrap scripts; dev mode also needs eval.
      `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "form-action 'self' https: http://localhost:* http://127.0.0.1:*",
      "base-uri 'self'",
      "object-src 'none'",
    ].join("; "),
  },
];

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: path.join(import.meta.dirname, "../../"),
  transpilePackages: ["@command/core", "@command/db", "@command/mcp"],
  serverExternalPackages: ["pg"],
  poweredByHeader: false,
  // Logo uploads are capped at 1 MB in core; leave room for the form encoding.
  experimental: { serverActions: { bodySizeLimit: "2mb" } },
  async headers() {
    // /api/media sets its own, stricter policy (a sandboxing CSP for uploaded images).
    return [{ source: "/((?!api/media/).*)", headers: securityHeaders }];
  },
};

export default nextConfig;
