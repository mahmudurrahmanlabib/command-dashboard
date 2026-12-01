import { describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { BlockedAddressError, classifyAddress, createHttpClient, pinnedLookup, resolveChecked, type Transport } from "../src/safe-fetch";

const res = (status: number, headers: Record<string, string>, body = "") => ({ status, headers, body: Buffer.from(body) });
const lookup = (map: Record<string, string[]>) => async (host: string) => (map[host] ?? []).map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));

describe("address classification", () => {
  it("never allows metadata, link-local, multicast or unspecified addresses", () => {
    for (const ip of ["169.254.169.254", "0.0.0.0", "224.0.0.1", "255.255.255.255", "fe80::1", "ff02::1", "::", "fd00:ec2::254", "::ffff:169.254.169.254"]) {
      expect(classifyAddress(ip), ip).toBe("blocked");
    }
  });

  it("treats loopback, RFC 1918, CGNAT and unique local addresses as private", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.5.4", "192.168.1.1", "100.64.0.1", "::1", "fd12:3456::1", "::ffff:10.0.0.1"]) {
      expect(classifyAddress(ip), ip).toBe("private");
    }
  });

  it("treats ordinary internet addresses as public", () => {
    for (const ip of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"]) expect(classifyAddress(ip), ip).toBe("public");
  });
});

describe("resolving", () => {
  it("refuses a host that resolves to a private address unless private networks are allowed", async () => {
    const l = lookup({ "nas.example": ["192.168.1.20"] });
    await expect(resolveChecked("nas.example", { allowPrivate: false }, l)).rejects.toBeInstanceOf(BlockedAddressError);
    await expect(resolveChecked("nas.example", { allowPrivate: true }, l)).resolves.toMatchObject({ address: "192.168.1.20" });
  });

  it("refuses a host with one public and one blocked address", async () => {
    const l = lookup({ "mixed.example": ["93.184.216.34", "169.254.169.254"] });
    await expect(resolveChecked("mixed.example", { allowPrivate: true }, l)).rejects.toBeInstanceOf(BlockedAddressError);
  });

  it("refuses cloud metadata host names outright", async () => {
    await expect(resolveChecked("metadata.google.internal", { allowPrivate: true }, lookup({}))).rejects.toBeInstanceOf(BlockedAddressError);
  });
});

describe("the client", () => {
  it("connects to the checked address and drops credentials on a cross-origin redirect", async () => {
    const seen: { url: string; address?: string; auth?: string }[] = [];
    const transport: Transport = async ({ url, address, headers }) => {
      seen.push({ url: url.toString(), address: address?.address, auth: headers.authorization });
      if (url.hostname === "api.example") return res(302, { location: "https://cdn.example/file" });
      return res(200, { "content-type": "application/json" }, '{"ok":true}');
    };
    const http = createHttpClient({ allowPrivate: false }, { transport, lookup: lookup({ "api.example": ["93.184.216.34"], "cdn.example": ["93.184.216.35"] }) });
    const body = await http.json<{ ok: boolean }>({ url: "https://api.example/start", headers: { authorization: "Bearer secret-token" } });
    expect(body.ok).toBe(true);
    expect(seen[0]).toMatchObject({ address: "93.184.216.34", auth: "Bearer secret-token" });
    expect(seen[1]).toMatchObject({ address: "93.184.216.35", auth: undefined });
  });

  it("checks a redirect target again and refuses a private one", async () => {
    const transport: Transport = async ({ url }) =>
      url.hostname === "public.example" ? res(301, { location: "http://127.0.0.1:8080/admin" }) : res(200, {}, "x");
    const http = createHttpClient({ allowPrivate: false }, { transport, lookup: lookup({ "public.example": ["93.184.216.34"] }) });
    await expect(http.request({ url: "https://public.example/" })).rejects.toBeInstanceOf(BlockedAddressError);
  });

  it("retries a 503 for GET but never for POST", async () => {
    let calls = 0;
    const transport: Transport = async () => {
      calls++;
      return calls === 1 ? res(503, { "retry-after": "0" }) : res(200, {}, "{}");
    };
    const http = createHttpClient({ allowPrivate: false }, { transport, lookup: lookup({ "api.example": ["93.184.216.34"] }) });
    expect((await http.request({ url: "https://api.example/" })).status).toBe(200);
    expect(calls).toBe(2);
    calls = 0;
    expect((await http.request({ url: "https://api.example/", method: "POST", json: {} })).status).toBe(503);
    expect(calls).toBe(1);
  });

  it("refuses credentials in the URL and non-http schemes", async () => {
    const http = createHttpClient({ allowPrivate: true }, { transport: async () => ({ status: 200, headers: {}, body: Buffer.from("") }), lookup: lookup({ "a.example": ["93.184.216.34"] }) });
    await expect(http.request({ url: "https://user:pass@a.example/" })).rejects.toBeInstanceOf(BlockedAddressError);
    await expect(http.request({ url: "file:///etc/passwd" })).rejects.toBeInstanceOf(BlockedAddressError);
  });
});

describe("real requests to a hostname", () => {
  it("pinnedLookup answers both lookup call shapes Node uses", () => {
    const l = pinnedLookup({ address: "10.0.0.5", family: 4 });
    l("svc", { all: true }, (err, a) => expect([err, a]).toEqual([null, [{ address: "10.0.0.5", family: 4 }]]));
    l("svc", {}, (err, a, f) => expect([err, a, f]).toEqual([null, "10.0.0.5", 4]));
  });

  it("connects to the checked address when the URL names a host (Node's default transport)", async () => {
    const server = http.createServer((_req, res) => res.end('{"ok":true}'));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as AddressInfo;
    try {
      const client = createHttpClient({ allowPrivate: true }, { lookup: lookup({ "docker-proxy": ["127.0.0.1"] }) });
      expect(await client.json<{ ok: boolean }>({ url: `http://docker-proxy:${port}/version` })).toEqual({ ok: true });
    } finally {
      server.close();
    }
  });
});
