import type { NextConfig } from "next";
import path from "node:path";
import { BASE_SECURITY_HEADERS, contentSecurityPolicy } from "./src/lib/security-headers";

const securityHeaders = [
  ...BASE_SECURITY_HEADERS,
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: contentSecurityPolicy("'none'") },
];

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: path.join(import.meta.dirname, "../../"),
  transpilePackages: ["@command/core", "@command/db", "@command/mcp"],
  serverExternalPackages: ["pg"],
  poweredByHeader: false,
  // Logo uploads are capped at 1 MB in core; leave room for the form encoding.
  experimental: { serverActions: { bodySizeLimit: "2mb" } },
  async redirects() {
    // The Businesses section is now Organizations; keep old links working.
    return [
      { source: "/businesses", destination: "/organizations", permanent: true },
      { source: "/businesses/:orgId", destination: "/organizations/:orgId", permanent: true },
    ];
  },
  async headers() {
    // /api/media sets its own, stricter policy (a sandboxing CSP for uploaded images).
    // /embed/ gets its headers from src/proxy.ts, so framing can be configured at runtime.
    return [{ source: "/((?!api/media/|embed/).*)", headers: securityHeaders }];
  },
};

export default nextConfig;
