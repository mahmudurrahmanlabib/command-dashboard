/**
 * The one way Command makes outbound HTTP requests to services people connect
 * (threat model T10). Every connector goes through it.
 *
 *  - Resolves the host once, checks every address, then connects to the
 *    checked address (no DNS rebinding between check and connect). The TLS
 *    name and Host header stay the hostname.
 *  - Never reaches cloud metadata, link-local, multicast or unspecified
 *    addresses. Private and loopback addresses only when the connector talks
 *    to self-hosted services (Uptime Kuma on the LAN, Hermes on localhost) and
 *    the deployment allows it (COMMAND_ALLOW_PRIVATE_NETWORKS, default true:
 *    Command is self-hosted, and its admins add these connections).
 *  - Caps time and response size, decompresses gzip/deflate within the cap,
 *    follows at most three redirects (each one checked again, credentials
 *    dropped when the origin changes), and retries idempotent requests on
 *    429/502/503/504 and network errors with backoff, honoring Retry-After.
 *
 * Node's http/https modules are used directly (not fetch) because only they
 * let us pin the connection to the address we checked.
 */
import { lookup as dnsLookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import zlib from "node:zlib";

export type HttpMethod = "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE" | "PROPFIND" | "REPORT";

export type HttpRequest = {
  url: string;
  method?: HttpMethod;
  headers?: Record<string, string | undefined>;
  /** A raw body. Use `json` or `form` for the common cases. */
  body?: string | Buffer;
  json?: unknown;
  form?: Record<string, string>;
  timeoutMs?: number;
  maxBytes?: number;
  /** Retries for idempotent methods. Default 2. Non-idempotent methods never retry. */
  retries?: number;
  signal?: AbortSignal;
};

export type HttpResponse = {
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  /** The final URL after redirects. */
  url: string;
  text: string;
  json<T = unknown>(): T;
};

export type NetworkPolicy = {
  /** Allow private and loopback addresses (self-hosted services). Never metadata or link-local. */
  allowPrivate: boolean;
  /** TLS for services with their own CA or client certificates (Docker over TLS, self-signed Proxmox). */
  tls?: { ca?: string; cert?: string; key?: string; rejectUnauthorized?: boolean };
  /** Connect through a Unix socket instead of TCP (the local Docker socket). */
  socketPath?: string;
};

export interface HttpClient {
  request(req: HttpRequest): Promise<HttpResponse>;
  /** request(), then JSON, throwing HttpError for any non-2xx status. */
  json<T = unknown>(req: HttpRequest): Promise<T>;
}

export class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    /** Start of the response body, for error messages. Provider text: untrusted. */
    readonly body: string,
    /** The URL without its query string (queries can carry keys). */
    readonly url: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

/** A request the network policy refused. Never retried. */
export class BlockedAddressError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BlockedAddressError";
  }
}

const USER_AGENT = "Command/0.2 (self-hosted dashboard)";
const DEFAULT_TIMEOUT = 20_000;
const DEFAULT_MAX_BYTES = 5_000_000;
const MAX_REDIRECTS = 3;
const IDEMPOTENT = new Set<HttpMethod>(["GET", "HEAD", "PUT", "DELETE", "PROPFIND", "REPORT"]);
const RETRY_STATUS = new Set([429, 502, 503, 504]);

/** Whether this deployment lets connectors reach private networks at all. */
export function privateNetworksAllowed(): boolean {
  return process.env.COMMAND_ALLOW_PRIVATE_NETWORKS !== "false";
}

/* Address checks ----------------------------------------------------------- */

function v4ToInt(ip: string): number {
  return ip.split(".").reduce((n, part) => (n << 8) + Number(part), 0) >>> 0;
}

function inV4(ip: string, cidr: string): boolean {
  const [base, bits] = cidr.split("/") as [string, string];
  const mask = Number(bits) === 0 ? 0 : (~0 << (32 - Number(bits))) >>> 0;
  return (v4ToInt(ip) & mask) === (v4ToInt(base) & mask);
}

/** Eight 16-bit groups of an IPv6 address, or null when it isn't one. */
function v6Groups(ip: string): number[] | null {
  let addr = ip.toLowerCase().split("%")[0]!;
  // An embedded IPv4 tail (::ffff:10.0.0.1) becomes two groups.
  const tail = addr.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (tail) {
    const n = v4ToInt(tail[1]!);
    addr = addr.slice(0, -tail[1]!.length) + `${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const [head, rest] = addr.split("::");
  const h = head ? head.split(":") : [];
  const r = rest !== undefined ? (rest ? rest.split(":") : []) : [];
  const groups = rest !== undefined ? [...h, ...Array(8 - h.length - r.length).fill("0"), ...r] : h;
  if (groups.length !== 8) return null;
  const nums = groups.map((g) => parseInt(g || "0", 16));
  return nums.some((x) => Number.isNaN(x) || x < 0 || x > 0xffff) ? null : nums;
}

export type AddressClass = "public" | "private" | "blocked";

/** Classify an IP address: always blocked (metadata, link-local, multicast…), private, or public. */
export function classifyAddress(ip: string): AddressClass {
  const family = net.isIP(ip);
  if (family === 4) {
    if (["0.0.0.0/8", "169.254.0.0/16", "224.0.0.0/4", "240.0.0.0/4", "192.0.0.0/24"].some((c) => inV4(ip, c))) return "blocked";
    if (["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.0/8", "100.64.0.0/10", "198.18.0.0/15"].some((c) => inV4(ip, c))) return "private";
    return "public";
  }
  if (family === 6) {
    const g = v6Groups(ip);
    if (!g) return "blocked";
    if (g.every((x) => x === 0)) return "blocked"; // ::
    if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return "private"; // ::1
    // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible forms: judge the IPv4 address inside.
    if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0) && (g[6]! | g[7]!) !== 0) {
      return classifyAddress(`${g[6]! >> 8}.${g[6]! & 0xff}.${g[7]! >> 8}.${g[7]! & 0xff}`);
    }
    if ((g[0]! & 0xffc0) === 0xfe80) return "blocked"; // link-local
    if ((g[0]! & 0xff00) === 0xff00) return "blocked"; // multicast
    if (g[0] === 0xfd00 && g[1] === 0x0ec2) return "blocked"; // AWS metadata (fd00:ec2::254)
    if ((g[0]! & 0xfe00) === 0xfc00) return "private"; // unique local
    if (g[0] === 0x64 && g[1] === 0xff9b) return "blocked"; // NAT64 can reach anything; refuse
    return "public";
  }
  return "blocked";
}

const BLOCKED_HOSTNAMES = new Set(["metadata.google.internal", "metadata", "instance-data", "instance-data.ec2.internal"]);

type LookupFn = (hostname: string) => Promise<{ address: string; family: number }[]>;

const systemLookup: LookupFn = (hostname) =>
  new Promise((resolve, reject) => dnsLookup(hostname, { all: true, verbatim: true }, (err, addrs) => (err ? reject(err) : resolve(addrs))));

/** Resolve once and check every address. Returns the address to connect to. */
export async function resolveChecked(hostname: string, policy: Pick<NetworkPolicy, "allowPrivate">, lookup: LookupFn = systemLookup): Promise<{ address: string; family: number }> {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (BLOCKED_HOSTNAMES.has(host)) throw new BlockedAddressError(`${host} is not allowed`);
  const addrs = net.isIP(host) ? [{ address: host, family: net.isIP(host) }] : await lookup(host);
  if (!addrs.length) throw new BlockedAddressError(`${host} did not resolve`);
  for (const a of addrs) {
    const cls = classifyAddress(a.address);
    if (cls === "blocked") throw new BlockedAddressError(`${host} resolves to an address Command never connects to`);
    if (cls === "private" && !policy.allowPrivate) {
      throw new BlockedAddressError(`${host} is on a private network. Private addresses are turned off for this connection${privateNetworksAllowed() ? "" : " (COMMAND_ALLOW_PRIVATE_NETWORKS=false)"}`);
    }
  }
  return addrs[0]!;
}

/* Transport ---------------------------------------------------------------- */

type RawResponse = { status: number; headers: Record<string, string>; body: Buffer };

export type Transport = (args: {
  url: URL;
  method: HttpMethod;
  headers: Record<string, string>;
  body?: Buffer;
  address?: { address: string; family: number };
  policy: NetworkPolicy;
  timeoutMs: number;
  maxBytes: number;
  signal?: AbortSignal;
}) => Promise<RawResponse>;

type LookupCallback = (err: Error | null, address: string | { address: string; family: number }[], family?: number) => void;

/**
 * A `lookup` for http.request that always answers with the address we already checked.
 * Node calls it with `{ all: true }` (autoSelectFamily, the default since Node 20) and then
 * expects an array; without `all` it expects (address, family).
 */
export function pinnedLookup(address: { address: string; family: number }) {
  return (_host: string, opts: unknown, cb: LookupCallback) => {
    const all = typeof opts === "object" && opts !== null && (opts as { all?: boolean }).all === true;
    if (all) cb(null, [{ address: address.address, family: address.family }]);
    else cb(null, address.address, address.family);
  };
}

const nodeTransport: Transport =({ url, method, headers, body, address, policy, timeoutMs, maxBytes, signal }) =>
  new Promise<RawResponse>((resolve, reject) => {
    const isHttps = url.protocol === "https:";
    const options: https.RequestOptions = {
      method,
      host: url.hostname.replace(/^\[|\]$/g, ""),
      port: url.port || (isHttps ? 443 : 80),
      path: `${url.pathname}${url.search}`,
      headers,
      // Connect to the address we checked, not whatever DNS says now.
      ...(address ? { lookup: pinnedLookup(address) } : {}),
      ...(policy.socketPath ? { socketPath: policy.socketPath } : {}),
      ...(isHttps
        ? {
            servername: net.isIP(url.hostname) ? undefined : url.hostname,
            ca: policy.tls?.ca,
            cert: policy.tls?.cert,
            key: policy.tls?.key,
            rejectUnauthorized: policy.tls?.rejectUnauthorized ?? true,
          }
        : {}),
      agent: false,
    };
    const req = (isHttps ? https : http).request(options, (res) => {
      const enc = String(res.headers["content-encoding"] ?? "").toLowerCase();
      const stream = enc === "gzip" ? res.pipe(zlib.createGunzip()) : enc === "deflate" ? res.pipe(zlib.createInflate()) : enc === "br" ? res.pipe(zlib.createBrotliDecompress()) : res;
      const chunks: Buffer[] = [];
      let size = 0;
      stream.on("data", (c: Buffer) => {
        size += c.length;
        if (size > maxBytes) {
          req.destroy(new Error(`Response larger than ${Math.round(maxBytes / 1_000_000)} MB`));
          return;
        }
        chunks.push(c);
      });
      stream.on("end", () => {
        const h: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) h[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : String(v);
        resolve({ status: res.statusCode ?? 0, headers: h, body: Buffer.concat(chunks) });
      });
      stream.on("error", reject);
    });
    const timer = setTimeout(() => req.destroy(new Error(`Timed out after ${Math.round(timeoutMs / 1000)} s`)), timeoutMs);
    const onAbort = () => req.destroy(new Error("Cancelled"));
    signal?.addEventListener("abort", onAbort, { once: true });
    req.on("error", reject);
    req.on("close", () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    });
    if (body) req.write(body);
    req.end();
  });

/* Client -------------------------------------------------------------------- */

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), reject(new Error("Cancelled"))), { once: true });
  });

export function stripQuery(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return "(invalid URL)";
  }
}

function retryDelay(attempt: number, retryAfter?: string): number {
  const seconds = retryAfter ? Number(retryAfter) : NaN;
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(20_000, seconds * 1000);
  const date = retryAfter ? Date.parse(retryAfter) : NaN;
  if (Number.isFinite(date)) return Math.min(20_000, Math.max(0, date - Date.now()));
  return Math.min(8_000, 500 * 2 ** attempt) + Math.floor(Math.random() * 250);
}

export function createHttpClient(policy: NetworkPolicy, deps: { lookup?: LookupFn; transport?: Transport } = {}): HttpClient {
  const transport = deps.transport ?? nodeTransport;
  const lookup = deps.lookup ?? systemLookup;
  const effective: NetworkPolicy = { ...policy, allowPrivate: policy.allowPrivate && privateNetworksAllowed() };

  async function once(req: HttpRequest): Promise<HttpResponse> {
    const method = req.method ?? "GET";
    const headers: Record<string, string> = { "user-agent": USER_AGENT, "accept-encoding": "gzip, deflate" };
    for (const [k, v] of Object.entries(req.headers ?? {})) if (v !== undefined) headers[k.toLowerCase()] = v;
    let body: Buffer | undefined;
    if (req.json !== undefined) {
      body = Buffer.from(JSON.stringify(req.json));
      headers["content-type"] ??= "application/json";
    } else if (req.form) {
      body = Buffer.from(new URLSearchParams(req.form).toString());
      headers["content-type"] ??= "application/x-www-form-urlencoded";
    } else if (req.body !== undefined) {
      body = typeof req.body === "string" ? Buffer.from(req.body) : req.body;
    }
    if (body) headers["content-length"] = String(body.length);

    let url = new URL(req.url);
    for (let hop = 0; ; hop++) {
      if (url.protocol !== "https:" && url.protocol !== "http:") throw new BlockedAddressError("Only http and https URLs are allowed");
      if (url.username || url.password) throw new BlockedAddressError("Put credentials in the connection's credential fields, not in the URL");
      const address = effective.socketPath ? undefined : await resolveChecked(url.hostname, effective, lookup);
      const raw = await transport({
        url,
        method,
        headers,
        body,
        address,
        policy: effective,
        timeoutMs: req.timeoutMs ?? DEFAULT_TIMEOUT,
        maxBytes: req.maxBytes ?? DEFAULT_MAX_BYTES,
        signal: req.signal,
      });
      const location = raw.headers.location;
      if ([301, 302, 303, 307, 308].includes(raw.status) && location && method === "GET" && hop < MAX_REDIRECTS) {
        const next = new URL(location, url);
        // Never carry credentials to another origin.
        if (next.origin !== url.origin) for (const k of ["authorization", "cookie", "x-api-key", "api-key"]) delete headers[k];
        url = next;
        continue;
      }
      const text = raw.body.toString("utf8");
      const finalUrl = url.toString();
      return {
        status: raw.status,
        ok: raw.status >= 200 && raw.status < 300,
        headers: raw.headers,
        url: finalUrl,
        text,
        json<T>() {
          try {
            return JSON.parse(text) as T;
          } catch {
            throw new HttpError(`Expected JSON from ${stripQuery(finalUrl)}`, raw.status, text.slice(0, 300), stripQuery(finalUrl));
          }
        },
      };
    }
  }

  async function request(req: HttpRequest): Promise<HttpResponse> {
    const method = req.method ?? "GET";
    const retries = IDEMPOTENT.has(method) ? (req.retries ?? 2) : 0;
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await once(req);
        if (RETRY_STATUS.has(res.status) && attempt < retries) {
          await sleep(retryDelay(attempt, res.headers["retry-after"]), req.signal);
          continue;
        }
        return res;
      } catch (e) {
        if (e instanceof BlockedAddressError || e instanceof HttpError || req.signal?.aborted || attempt >= retries) throw e;
        await sleep(retryDelay(attempt), req.signal);
      }
    }
  }

  return {
    request,
    async json<T>(req: HttpRequest): Promise<T> {
      const res = await request({ ...req, headers: { accept: "application/json", ...req.headers } });
      if (!res.ok) throw new HttpError(`${stripQuery(res.url)} answered ${res.status}`, res.status, res.text.slice(0, 500), stripQuery(res.url));
      return res.json<T>();
    },
  };
}
