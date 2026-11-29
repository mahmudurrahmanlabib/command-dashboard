/**
 * Communication: Gmail's unread count (OAuth, labels scope only: Command
 * never reads messages), and Slack messages in channels you pick, as
 * activity and a daily count. Replying and reading threads stay in their apps.
 */
import { z } from "zod";
import { ConnectorError, type ConnectorContext, type ConnectorDefinition, type DiscoveredActivity, type DiscoveredMetric } from "../connectors";
import { oauthJson, oauthSecretSchema, type OAuthSecret } from "../oauth-tokens";

const DAY = 86_400_000;

/* Gmail ---------------------------------------------------------------------------------- */

const gmailConfig = z.object({ labels: z.array(z.string().trim().min(1).max(100)).max(10).default(["INBOX"]) });
type GmailConfig = z.infer<typeof gmailConfig>;

export const gmail: ConnectorDefinition<GmailConfig, OAuthSecret> = {
  provider: "gmail",
  displayName: "Gmail",
  description: "Unread email in your inbox (and other labels you choose). Command can't read your messages.",
  category: "communication",
  logo: "gmail",
  docsUrl: "https://developers.google.com/gmail/api/reference/rest/v1/users.labels/get",
  auth: { kind: "oauth2", oauthProvider: "google", scopes: ["openid", "email", "https://www.googleapis.com/auth/gmail.labels"] },
  configFields: [{ key: "labels", label: "Labels to count", kind: "list", placeholder: "INBOX", help: "Label ids, separated by commas. INBOX by default." }],
  credentialFields: [],
  configSchema: gmailConfig,
  secretSchema: oauthSecretSchema,
  capabilities: ["metrics"],
  requiredPermissions: ["See and edit your email labels (no access to messages)"],
  minSyncIntervalSeconds: 300,
  appUrl: () => "https://mail.google.com/",
  async sync(ctx) {
    const day = ctx.now.toISOString().slice(0, 10);
    const metrics: DiscoveredMetric[] = [];
    let inbox: number | null = null;
    for (const label of ctx.config.labels) {
      const l = await oauthJson<{ name?: string; messagesUnread?: number; threadsUnread?: number }>(ctx as ConnectorContext<unknown, OAuthSecret>, "google", {
        url: `https://gmail.googleapis.com/gmail/v1/users/me/labels/${encodeURIComponent(label)}`,
        signal: ctx.signal,
      });
      const unread = l.threadsUnread ?? l.messagesUnread ?? 0;
      if (label === "INBOX") inbox = unread;
      metrics.push({ key: "email_unread", ...(label === "INBOX" ? {} : { dimension: l.name ?? label }), points: [{ day, value: unread }] });
    }
    return { metrics, state: { account: ctx.secret.account ?? null, inboxUnread: inbox } };
  },
};

/* Slack ---------------------------------------------------------------------------------- */

const slackConfig = z.object({
  /** Channel ids (C…). The bot must be in each channel. */
  channels: z.array(z.string().trim().regex(/^[CGD][A-Z0-9]{6,}$/, "Use channel ids like C0123456789")).min(1).max(20),
  workspaceUrl: z.string().url().optional(),
});
const slackSecret = z.object({ botToken: z.string().regex(/^xoxb-/, "Bot tokens start with xoxb-") });
type SlackConfig = z.infer<typeof slackConfig>;
type SlackSecret = z.infer<typeof slackSecret>;
type SlackCtx = ConnectorContext<SlackConfig, SlackSecret>;

type SlackMessage = { ts: string; user?: string; bot_id?: string; text?: string; subtype?: string; thread_ts?: string; reply_count?: number };

async function slack<T extends { ok: boolean; error?: string }>(ctx: SlackCtx, method: string, params: Record<string, string>): Promise<T> {
  const body = await ctx.http.json<T>({ url: `https://slack.com/api/${method}?${new URLSearchParams(params)}`, headers: { authorization: `Bearer ${ctx.secret.botToken}` }, signal: ctx.signal });
  // Slack answers 200 with ok: false for errors.
  if (!body.ok) {
    if (body.error === "invalid_auth" || body.error === "token_revoked") throw new ConnectorError("Slack rejected the bot token");
    if (body.error === "not_in_channel") throw new ConnectorError(`Invite the bot to ${params.channel ?? "the channel"} first (/invite @your-bot)`);
    if (body.error === "missing_scope") throw new ConnectorError("The bot token lacks a scope: it needs channels:history, groups:history, channels:read and users:read");
    throw new ConnectorError(`Slack: ${String(body.error ?? "request failed").slice(0, 100)}`);
  }
  return body;
}

export const slackConnector: ConnectorDefinition<SlackConfig, SlackSecret> = {
  provider: "slack",
  displayName: "Slack",
  description: "Recent messages in channels you choose, as activity, and how many messages each gets per day.",
  category: "communication",
  logo: "slack",
  docsUrl: "https://api.slack.com/methods/conversations.history",
  auth: { kind: "token" },
  configFields: [
    { key: "channels", label: "Channel ids", kind: "list", required: true, placeholder: "C0123456789", help: "Right-click a channel → View channel details → copy the id. Invite the bot to each." },
    { key: "workspaceUrl", label: "Workspace address (optional)", kind: "url", placeholder: "https://yourteam.slack.com" },
  ],
  credentialFields: [{ key: "botToken", label: "Bot token", kind: "secret", required: true, placeholder: "xoxb-…", help: "A Slack app with channels:history, groups:history, channels:read and users:read." }],
  configSchema: slackConfig,
  secretSchema: slackSecret,
  capabilities: ["activity", "metrics"],
  requiredPermissions: ["channels:history", "groups:history", "channels:read", "users:read"],
  minSyncIntervalSeconds: 300,
  appUrl: (c) => c.workspaceUrl ?? "https://app.slack.com/",
  async validate(ctx) {
    const me = await slack<{ ok: boolean; team?: string; user?: string }>(ctx, "auth.test", {});
    return { ok: true, detail: `${me.user ?? "bot"} in ${me.team ?? "Slack"}` };
  },
  async sync(ctx) {
    const team = await slack<{ ok: boolean; team?: string; url?: string }>(ctx, "auth.test", {});
    const users = new Map<string, string>();
    try {
      const list = await slack<{ ok: boolean; members?: { id: string; real_name?: string; name?: string; profile?: { display_name?: string } }[] }>(ctx, "users.list", { limit: "500" });
      for (const u of list.members ?? []) users.set(u.id, u.profile?.display_name || u.real_name || u.name || u.id);
    } catch {
      // Names are a nicety; ids still identify the author.
    }
    const oldest = String((ctx.now.getTime() - 7 * DAY) / 1000);
    const activity: DiscoveredActivity[] = [];
    const metrics: DiscoveredMetric[] = [];
    const days: string[] = [];
    for (let i = 6; i >= 0; i--) days.push(new Date(ctx.now.getTime() - i * DAY).toISOString().slice(0, 10));
    for (const channel of ctx.config.channels) {
      const info = await slack<{ ok: boolean; channel?: { name?: string } }>(ctx, "conversations.info", { channel });
      const name = info.channel?.name ? `#${info.channel.name}` : channel;
      const history = await slack<{ ok: boolean; messages?: SlackMessage[] }>(ctx, "conversations.history", { channel, oldest, limit: "200" });
      const perDay = new Map(days.map((d) => [d, 0]));
      for (const m of history.messages ?? []) {
        if (m.subtype && !["thread_broadcast", "bot_message"].includes(m.subtype)) continue;
        const at = new Date(Number(m.ts) * 1000);
        const d = at.toISOString().slice(0, 10);
        if (perDay.has(d)) perDay.set(d, perDay.get(d)! + 1);
        const base = (ctx.config.workspaceUrl ?? team.url ?? "").replace(/\/+$/, "");
        activity.push({
          externalId: `${channel}:${m.ts}`,
          kind: "message",
          title: (m.text ?? "").replace(/<[^>]+>/g, "").slice(0, 200) || "(message)",
          detail: `${name}${m.reply_count ? ` · ${m.reply_count} replies` : ""}`,
          actor: m.user ? (users.get(m.user) ?? m.user) : "bot",
          url: base ? `${base}/archives/${channel}/p${m.ts.replace(".", "")}` : undefined,
          occurredAt: at,
        });
      }
      metrics.push({ key: "messages", dimension: name, points: [...perDay].map(([day, value]) => ({ day, value })) });
    }
    // The total across channels, for KPIs.
    const total = days.map((day) => ({ day, value: metrics.reduce((n, m) => n + (m.points.find((p) => p.day === day)?.value ?? 0), 0) }));
    metrics.push({ key: "messages", points: total });
    return { activity: activity.sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime()).slice(0, 200), metrics, state: { account: team.team ?? null, channels: ctx.config.channels.length } };
  },
};
