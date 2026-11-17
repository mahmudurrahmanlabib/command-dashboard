/** Plain labels and helpers shared by server pages and client components (no "use client", so servers can call them). */

export const AI_ACCESS_LABEL: Record<string, string> = { read_write: "Read and propose", read: "Read only", off: "Off" };

/** "Chrome on macOS", "Claude app on macOS", "Script (node)": enough to recognize a device. */
export function describeDevice(ua: string | null | undefined): { label: string; kind: "desktop" | "phone" | "app" | "script" } {
  if (!ua) return { label: "Unknown device", kind: "desktop" };
  if (/^(node|undici|node-fetch|curl|python|Go-http-client)/i.test(ua)) return { label: `Script (${ua.split(/[/ ]/)[0]})`, kind: "script" };
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : null;
  const app = /Claude\//.test(ua) ? "Claude app" : /ChatGPT/.test(ua) ? "ChatGPT app" : null;
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\//.test(ua)
      ? "Opera"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /HeadlessChrome/.test(ua)
          ? "Headless Chrome"
          : /Chrome\//.test(ua)
            ? "Chrome"
            : /Safari\//.test(ua)
              ? "Safari"
              : "Browser";
  const name = app ?? browser;
  return { label: os ? `${name} on ${os}` : name, kind: app ? "app" : os === "iOS" || os === "Android" ? "phone" : "desktop" };
}

