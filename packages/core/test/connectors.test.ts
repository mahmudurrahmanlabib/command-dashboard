/**
 * Connectors against canned provider responses: each one turns what the provider says into
 * facts, metrics, events and models correctly, and never invents a value. No network.
 */
import { describe, expect, it } from "vitest";
import type { ConnectorContext, ConnectorDefinition } from "../src/connectors";
import { HttpError, type HttpClient, type HttpRequest, type HttpResponse } from "../src/safe-fetch";
import { anthropic } from "../src/connectors/anthropic";
import { mapBooking } from "../src/connectors/calcom";
import { mapGoogleEvent } from "../src/connectors/google-calendar";
import { hermes, hermesPlatforms, hermesTime } from "../src/connectors/hermes";
import { openai } from "../src/connectors/openai";
import { mapOutlookEvent } from "../src/connectors/outlook-calendar";
import { parsePrometheusText, parseQueries } from "../src/connectors/prometheus";
import { monthlyAmount, stripe } from "../src/connectors/stripe";
import { uptimeKuma } from "../src/connectors/uptime-kuma";

type Route = (req: HttpRequest) => { status?: number; body: unknown } | undefined;

function fakeHttp(route: Route): HttpClient & { calls: HttpRequest[] } {
  const calls: HttpRequest[] = [];
  const respond = async (req: HttpRequest): Promise<HttpResponse> => {
    calls.push(req);
    const r = route(req);
    const status = r?.status ?? (r ? 200 : 404);
    const text = r ? (typeof r.body === "string" ? r.body : JSON.stringify(r.body)) : "not found";
    return { status, ok: status >= 200 && status < 300, headers: {}, url: req.url, text, json: <T>() => JSON.parse(text) as T };
  };
  return {
    calls,
    request: respond,
    async json<T>(req: HttpRequest) {
      const res = await respond(req);
      if (!res.ok) throw new HttpError(`${req.url} answered ${res.status}`, res.status, res.text, req.url);
      return res.json<T>();
    },
  };
}

function ctxFor<C, S>(def: ConnectorDefinition<C, S>, config: unknown, secret: unknown, http: HttpClient, extra: Partial<ConnectorContext> = {}): ConnectorContext<C, S> {
  return {
    connectionId: "con_test",
    connectionName: "Test",
    config: def.configSchema.parse(config),
    secret: def.secretSchema.parse(secret),
    http,
    signal: new AbortController().signal,
    now: new Date("2026-11-29T12:00:00Z"),
    lastSyncAt: null,
    saveSecret: async () => {},
    ...extra,
  } as ConnectorContext<C, S>;
}

describe("Stripe", () => {
  it("normalizes subscription prices to a monthly amount, with a percentage discount", () => {
    expect(
      monthlyAmount({
        items: { data: [{ quantity: 2, price: { unit_amount: 1000, currency: "usd", recurring: { interval: "month", interval_count: 1 } } }, { price: { unit_amount: 12000, currency: "usd", recurring: { interval: "year", interval_count: 1 } } }] },
        discount: { coupon: { percent_off: 50 } },
      }),
    ).toEqual({ currency: "USD", amount: 15 });
  });

  it("writes revenue, refunds and payments per day, explicit zeros for quiet days, and MRR for today", async () => {
    const day = (iso: string) => Math.floor(Date.parse(iso) / 1000);
    const http = fakeHttp((req) => {
      const u = new URL(req.url);
      if (u.pathname === "/v1/balance_transactions")
        return {
          body: {
            has_more: false,
            data: [
              { id: "txn_1", amount: 5000, fee: 175, net: 4825, currency: "usd", type: "charge", created: day("2026-11-28T10:00:00Z") },
              { id: "txn_2", amount: 2500, fee: 100, net: 2400, currency: "usd", type: "charge", created: day("2026-11-28T11:00:00Z") },
              { id: "txn_3", amount: -1000, fee: 0, net: -1000, currency: "usd", type: "refund", created: day("2026-11-29T09:00:00Z") },
            ],
          },
        };
      if (u.pathname === "/v1/subscriptions" && u.searchParams.get("status") === "active")
        return { body: { has_more: false, data: [{ id: "sub_1", status: "active", created: day("2026-10-01T00:00:00Z"), customer: "cus_1", items: { data: [{ quantity: 1, price: { unit_amount: 4900, currency: "usd", recurring: { interval: "month", interval_count: 1 } } }] } }] } };
      if (u.pathname === "/v1/subscriptions") return { body: { has_more: false, data: [] } };
      if (u.pathname === "/v1/customers") return { body: { has_more: false, data: [{ id: "cus_2", created: day("2026-11-28T08:00:00Z"), name: "Ada" }] } };
      if (u.pathname === "/v1/charges") return { body: { has_more: false, data: [{ id: "ch_1", amount: 5000, currency: "usd", created: day("2026-11-28T10:00:00Z"), paid: true, status: "succeeded", billing_details: { name: "Ada" } }] } };
      return undefined;
    });
    const out = await stripe.sync(ctxFor(stripe, { backfillDays: 7 }, { apiKey: "rk_test_123abc" }, http));
    const metric = (key: string) => out.metrics!.find((m) => m.key === key)!;
    const value = (key: string, d: string) => metric(key).points.find((p) => p.day === d)?.value;
    expect(value("revenue", "2026-11-28")).toBe(75);
    expect(value("revenue", "2026-11-27")).toBe(0);
    expect(value("refunds", "2026-11-29")).toBe(10);
    expect(value("net_revenue", "2026-11-28")).toBe(72.25);
    expect(value("transactions", "2026-11-28")).toBe(2);
    expect(metric("mrr")).toMatchObject({ currency: "USD", points: [{ day: "2026-11-29", value: 49 }] });
    expect(value("customers_new", "2026-11-28")).toBe(1);
    expect(out.activity!.find((a) => a.kind === "transaction")).toMatchObject({ title: "Payment from Ada", amount: 50, currency: "USD" });
    // Every call carries the key as a bearer token, never in the URL.
    expect(http.calls.every((c) => c.headers?.authorization === "Bearer rk_test_123abc" && !c.url.includes("rk_test"))).toBe(true);
  });
});

describe("Anthropic", () => {
  it("lists models with a standard key and says usage is unavailable without an Admin key", async () => {
    const http = fakeHttp((req) => (req.url.startsWith("https://api.anthropic.com/v1/models") ? { body: { data: [{ id: "claude-opus-5-5", display_name: "Claude Opus 5.5", max_input_tokens: 1_000_000, max_tokens: 128_000 }], has_more: false } } : undefined));
    const out = await anthropic.sync(ctxFor(anthropic, {}, { apiKey: "sk-ant-api03-test" }, http));
    expect(out.models).toEqual([expect.objectContaining({ externalId: "claude-opus-5-5", contextWindow: 1_000_000, maxOutputTokens: 128_000 })]);
    expect(out.metrics).toBeUndefined();
    expect(out.state!.usage).toMatchObject({ available: false });
    expect(http.calls[0]!.headers!["x-api-key"]).toBe("sk-ant-api03-test");
  });

  it("turns analytics rows into daily tokens and cost per model plus totals, with costs in dollars", async () => {
    const http = fakeHttp((req) => {
      if (req.url.includes("/v1/organizations/me")) return { body: { name: "Atlas" } };
      if (req.url.includes("/v1/organizations/analytics/usage")) {
        expect(req.headers!["anthropic-beta"]).toBe("analytics-usage-cost-2026-08-24");
        return {
          body: {
            has_more: false,
            data: [
              { starting_at: "2026-11-28T00:00:00Z", group: { model: "claude-opus-5-5" }, usage: { uncached_input_tokens: 1000, cache_read_input_tokens: 500, cache_creation: { ephemeral_5m_input_tokens: 100 }, output_tokens: 300, requests: 7 } },
              { starting_at: "2026-11-28T00:00:00Z", group: { model: "claude-haiku-5-5" }, usage: { uncached_input_tokens: 50, output_tokens: 20, requests: 3 } },
            ],
          },
        };
      }
      if (req.url.includes("/v1/organizations/analytics/cost")) return { body: { has_more: false, data: [{ starting_at: "2026-11-28T00:00:00Z", group: { model: "claude-opus-5-5" }, cost: { amount: "1234.000000", currency: "USD" } }] } };
      return undefined;
    });
    const out = await anthropic.sync(ctxFor(anthropic, { backfillDays: 3 }, { adminKey: "sk-ant-admin01-test" }, http));
    const total = (key: string) => out.metrics!.find((m) => m.key === key && !m.dimension)!.points.find((p) => p.day === "2026-11-28")!.value;
    expect(total("ai_input_tokens")).toBe(1050);
    expect(total("ai_cached_tokens")).toBe(600);
    expect(total("ai_output_tokens")).toBe(320);
    expect(total("ai_requests")).toBe(10);
    expect(total("ai_cost")).toBeCloseTo(12.34);
    expect(out.metrics!.some((m) => m.key === "ai_output_tokens" && m.dimension === "claude-haiku-5-5")).toBe(true);
    expect(out.state).toMatchObject({ account: "Atlas", usage: { available: true }, cost: { available: true } });
  });
});

describe("OpenAI", () => {
  it("keeps cached tokens apart from input tokens and reads costs in dollars", async () => {
    const http = fakeHttp((req) => {
      if (req.url.includes("/organization/usage/completions"))
        return { body: { has_more: false, data: [{ start_time: Date.parse("2026-11-28T00:00:00Z") / 1000, results: [{ model: "gpt-5", input_tokens: 1000, input_cached_tokens: 400, output_tokens: 200, num_model_requests: 5 }] }] } };
      if (req.url.includes("/organization/costs")) return { body: { has_more: false, data: [{ start_time: Date.parse("2026-11-28T00:00:00Z") / 1000, results: [{ amount: { value: 1.25, currency: "usd" } }] }] } };
      return undefined;
    });
    const out = await openai.sync(ctxFor(openai, { backfillDays: 3 }, { adminKey: "sk-admin-test" }, http));
    const total = (key: string) => out.metrics!.find((m) => m.key === key && !m.dimension)!.points.find((p) => p.day === "2026-11-28")!.value;
    expect(total("ai_input_tokens")).toBe(600);
    expect(total("ai_cached_tokens")).toBe(400);
    expect(total("ai_cost")).toBe(1.25);
    expect(out.models).toEqual([]);
  });
});

describe("Hermes", () => {
  it("reads times in seconds or ISO, and platforms as a list or a map", () => {
    expect(hermesTime(1764417600)!.toISOString()).toBe("2025-11-29T12:00:00.000Z");
    expect(hermesTime("2026-11-29T10:00:00Z")!.toISOString()).toBe("2026-11-29T10:00:00.000Z");
    expect(hermesPlatforms({ telegram: { state: "connected" }, slack: false })).toEqual([
      { name: "telegram", state: "connected" },
      { name: "slack", state: "disconnected" },
    ]);
  });

  it("reports the agent, its sessions, today's usage and a failing channel as an issue", async () => {
    const http = fakeHttp((req) => {
      const path = new URL(req.url).pathname;
      if (path === "/health") return { body: { status: "ok", platform: "hermes-agent", version: "0.9.1" } };
      if (path === "/health/detailed") return { body: { status: "ok", readiness: { status: "ready" }, platforms: { telegram: { state: "connected" }, discord: { state: "error" } }, metrics_today: { requests: 42, messages: 17, tokens: 12345 }, active_agents: 2 } };
      if (path === "/v1/models") return { body: { object: "list", data: [{ id: "hermes-agent", owned_by: "hermes" }] } };
      if (path === "/v1/toolsets") return { body: { data: [{ name: "web", enabled: true, tools: ["search", "fetch"] }] } };
      if (path === "/v1/skills") return { body: { data: [{ name: "a" }, { name: "b" }] } };
      if (path === "/api/sessions") return { body: { data: [{ id: "s1", source: "telegram", title: "Refund question", started_at: Date.parse("2026-11-29T09:00:00Z") / 1000, message_count: 6, tool_call_count: 2, input_tokens: 900, output_tokens: 300 }] } };
      if (path === "/api/jobs") return { body: { jobs: [{ id: "j1", name: "Daily digest", enabled: true, last_run_at: Date.parse("2026-11-29T06:00:00Z") / 1000, last_status: "ok" }] } };
      return undefined;
    });
    const out = await hermes.sync(ctxFor(hermes, { baseUrl: "http://127.0.0.1:8642" }, { apiKey: "hermes-key-123" }, http));
    expect(out.resources![0]).toMatchObject({ type: "agent", metadata: { hermes: { status: "ready", version: "0.9.1", activeAgents: 2, toolsets: 1, tools: 2, skills: 2, jobs: 1, sessionsToday: 1 } } });
    expect(out.checks![0]).toMatchObject({ ok: true });
    expect(out.metrics!.find((m) => m.key === "ai_tokens")!.points[0]).toEqual({ day: "2026-11-29", value: 12345 });
    expect(out.activity!.find((a) => a.kind === "agent_session")).toMatchObject({ title: "Refund question", resourceExternalId: "hermes:gateway" });
    expect(out.incidents).toEqual([expect.objectContaining({ externalId: "platform:discord", severity: "warning" })]);
    expect(out.models![0]!.externalId).toBe("hermes-agent");
  });

  it("reports the agent down, not the sync failed, when the gateway can't be reached", async () => {
    const http: HttpClient = {
      request: async () => {
        throw new Error("connect ECONNREFUSED 127.0.0.1:8642");
      },
      json: async () => {
        throw new Error("connect ECONNREFUSED");
      },
    };
    const out = await hermes.sync(ctxFor(hermes, {}, {}, http));
    expect(out.checks![0]).toMatchObject({ ok: false });
    expect(out.incidents![0]).toMatchObject({ externalId: "unreachable", severity: "critical" });
    expect(out.resources![0]!.metadata).toMatchObject({ hermes: { status: "unreachable" } });
  });
});

describe("Uptime Kuma and Prometheus", () => {
  it("parses the Prometheus text format with escaped labels", () => {
    const s = parsePrometheusText('# HELP x\nmonitor_status{monitor_name="A \\"quoted\\"",monitor_type="http"} 1\nup 0 1700000000\n');
    expect(s).toEqual([
      { name: "monitor_status", labels: { monitor_name: 'A "quoted"', monitor_type: "http" }, value: 1 },
      { name: "up", labels: {}, value: 0 },
    ]);
    expect(parseQueries("CPU | percent | avg(rate(x[5m]))\n# comment\nbad line")).toEqual([{ label: "CPU", unit: "percent", expr: "avg(rate(x[5m]))", key: "custom:last:cpu" }]);
  });

  it("turns monitors into resources, checks and issues, and skips pending monitors' checks", async () => {
    const text = [
      'monitor_status{monitor_id="1",monitor_name="API",monitor_type="http",monitor_url="https://api.example.com",monitor_hostname="null",monitor_port="null"} 1',
      'monitor_response_time{monitor_id="1",monitor_name="API",monitor_type="http",monitor_url="https://api.example.com",monitor_hostname="null",monitor_port="null"} 123',
      'monitor_cert_days_remaining{monitor_id="1",monitor_name="API",monitor_type="http",monitor_url="https://api.example.com",monitor_hostname="null",monitor_port="null"} 9',
      'monitor_status{monitor_id="2",monitor_name="DB",monitor_type="port",monitor_url="null",monitor_hostname="db.lan",monitor_port="5432"} 0',
      'monitor_status{monitor_id="3",monitor_name="New",monitor_type="http",monitor_url="null",monitor_hostname="null",monitor_port="null"} 2',
    ].join("\n");
    const http = fakeHttp((req) => (req.url.endsWith("/metrics") ? { body: text } : undefined));
    const out = await uptimeKuma.sync(ctxFor(uptimeKuma, { baseUrl: "http://kuma.lan:3001" }, { apiKey: "uk_key" }, http));
    expect(out.resources!.map((r) => r.externalId)).toEqual(["kuma:1", "kuma:2", "kuma:3"]);
    expect(out.checks).toEqual([expect.objectContaining({ resourceExternalId: "kuma:1", ok: true, latencyMs: 123 }), expect.objectContaining({ resourceExternalId: "kuma:2", ok: false })]);
    expect(out.incidents!.map((i) => i.externalId).sort()).toEqual(["cert-expiring", "down"]);
    expect(http.calls[0]!.headers!.authorization).toBe(`Basic ${Buffer.from(":uk_key").toString("base64")}`);
  });
});

describe("calendar providers", () => {
  it("maps Google events: all-day dates, transparency, conference links, own response", () => {
    const e = mapGoogleEvent({
      id: "g1",
      status: "confirmed",
      summary: "Demo",
      start: { dateTime: "2026-11-30T10:00:00+06:00" },
      end: { dateTime: "2026-11-30T11:00:00+06:00" },
      iCalUID: "g1@google.com",
      transparency: "transparent",
      conferenceData: { entryPoints: [{ entryPointType: "video", uri: "https://meet.google.com/x" }] },
      attendees: [{ email: "me@x.com", self: true, responseStatus: "accepted" }, { email: "o@y.com", responseStatus: "needsAction" }],
    })!;
    expect(e).toMatchObject({ busy: false, meetingUrl: "https://meet.google.com/x", selfResponse: "accepted", icalUid: "g1@google.com" });
    expect(e.startsAt.toISOString()).toBe("2026-11-30T04:00:00.000Z");
    expect(mapGoogleEvent({ id: "w", eventType: "workingLocation", start: { date: "2026-11-30" }, end: { date: "2026-12-01" } })).toBeNull();
    expect(mapGoogleEvent({ id: "a", start: { date: "2026-12-24" }, end: { date: "2026-12-26" } })).toMatchObject({ allDay: true, startDate: "2026-12-24", endDate: "2026-12-26" });
  });

  it("maps Outlook events from UTC times without a zone marker", () => {
    const e = mapOutlookEvent({ id: "o1", subject: "Sync", start: { dateTime: "2026-11-30T09:00:00.0000000", timeZone: "UTC" }, end: { dateTime: "2026-11-30T09:30:00.0000000", timeZone: "UTC" }, showAs: "busy", responseStatus: { response: "tentativelyAccepted" } })!;
    expect(e.startsAt.toISOString()).toBe("2026-11-30T09:00:00.000Z");
    expect(e.selfResponse).toBe("tentative");
  });

  it("maps Cal.com bookings: status, video link, and a link to the booking", () => {
    const e = mapBooking({ uid: "bk_1", title: "Intro call", status: "cancelled", start: "2026-11-30T10:00:00.000Z", end: "2026-11-30T10:30:00.000Z", location: "https://app.cal.com/video/abc", hosts: [{ email: "me@x.com" }], attendees: [{ name: "Lee", email: "lee@y.com" }] }, "https://app.cal.com", "me@x.com")!;
    expect(e).toMatchObject({ source: "booking", status: "cancelled", meetingUrl: "https://app.cal.com/video/abc", htmlUrl: "https://app.cal.com/booking/bk_1" });
    expect(e.attendees).toHaveLength(2);
  });
});
