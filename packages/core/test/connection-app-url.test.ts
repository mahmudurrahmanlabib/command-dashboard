import { describe, expect, it } from "vitest";
import { connectionAppUrl } from "../src/overview";

describe("connectionAppUrl", () => {
  it("builds the provider's app link from the full stored config", () => {
    expect(connectionAppUrl("uptime-kuma", { baseUrl: "http://100.102.93.94:3001/" })).toBe("http://100.102.93.94:3001/dashboard");
  });

  it("returns undefined instead of throwing when the config lacks what the link needs", () => {
    expect(connectionAppUrl("uptime-kuma", {})).toBeUndefined();
    expect(connectionAppUrl("uptime-kuma", { accountId: undefined, host: undefined })).toBeUndefined();
    expect(connectionAppUrl("docker", { endpoint: "http://docker-proxy:2375" })).toBeUndefined();
    expect(connectionAppUrl("no-such-provider", {})).toBeUndefined();
  });
});
