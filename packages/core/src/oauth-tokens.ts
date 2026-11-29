/**
 * OAuth 2.0 for integrations that sign in at the provider (Google Calendar,
 * Gmail, Outlook): the providers' endpoints, the instance's OAuth app
 * (from the environment), and refreshing access tokens during a sync.
 *
 * The OAuth app is the operator's: they create it in Google Cloud or Azure
 * and set its id and secret in .env. Without it, "Connect" explains what to
 * set instead of failing. Tokens are stored encrypted with the connection.
 */
import { z } from "zod";
import { ConnectorError, type ConnectorContext } from "./connectors";
import { HttpError, type HttpClient } from "./safe-fetch";

export type OAuthProviderId = "google" | "microsoft";

export type OAuthProviderConfig = {
  id: OAuthProviderId;
  label: string;
  authorizeUrl: string;
  tokenUrl: string;
  userinfoUrl: string;
  clientId?: string;
  clientSecret?: string;
  /** The environment variables an operator sets to enable it. */
  env: string[];
  /** Where operators create the OAuth app. */
  consoleUrl: string;
  extraAuthParams: Record<string, string>;
};

export function oauthProvider(id: OAuthProviderId): OAuthProviderConfig {
  if (id === "google") {
    return {
      id,
      label: "Google",
      authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
      tokenUrl: "https://oauth2.googleapis.com/token",
      userinfoUrl: "https://openidconnect.googleapis.com/v1/userinfo",
      clientId: process.env.GOOGLE_OAUTH_CLIENT_ID || undefined,
      clientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET || undefined,
      env: ["GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET"],
      consoleUrl: "https://console.cloud.google.com/apis/credentials",
      // offline + consent: Google returns a refresh token every time, so syncs keep working.
      extraAuthParams: { access_type: "offline", prompt: "consent", include_granted_scopes: "true" },
    };
  }
  const tenant = (process.env.MICROSOFT_OAUTH_TENANT || "common").replace(/[^A-Za-z0-9.-]/g, "");
  return {
    id,
    label: "Microsoft",
    authorizeUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
    tokenUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
    userinfoUrl: "https://graph.microsoft.com/v1.0/me",
    clientId: process.env.MICROSOFT_OAUTH_CLIENT_ID || undefined,
    clientSecret: process.env.MICROSOFT_OAUTH_CLIENT_SECRET || undefined,
    env: ["MICROSOFT_OAUTH_CLIENT_ID", "MICROSOFT_OAUTH_CLIENT_SECRET", "MICROSOFT_OAUTH_TENANT (optional)"],
    consoleUrl: "https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade",
    extraAuthParams: { prompt: "select_account", response_mode: "query" },
  };
}

export function oauthConfigured(id: OAuthProviderId): boolean {
  const p = oauthProvider(id);
  return Boolean(p.clientId && p.clientSecret);
}

/** What an OAuth connection stores, encrypted. */
export const oauthSecretSchema = z.object({
  refreshToken: z.string().min(1),
  accessToken: z.string().optional(),
  /** Unix milliseconds. */
  expiresAt: z.number().optional(),
  scope: z.string().optional(),
  /** The account it signed in as, e.g. an email address. */
  account: z.string().optional(),
});
export type OAuthSecret = z.infer<typeof oauthSecretSchema>;

type TokenResponse = { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string; error_description?: string };

/** Exchange or refresh at the token endpoint. Throws ConnectorError with a reason a person can act on. */
export async function tokenRequest(http: HttpClient, provider: OAuthProviderConfig, form: Record<string, string>): Promise<Required<Pick<TokenResponse, "access_token">> & TokenResponse> {
  if (!provider.clientId || !provider.clientSecret) {
    throw new ConnectorError(`${provider.label} sign-in isn't set up on this instance. Set ${provider.env.join(", ")} in .env and restart Command`);
  }
  const res = await http.request({
    url: provider.tokenUrl,
    method: "POST",
    form: { client_id: provider.clientId, client_secret: provider.clientSecret, ...form },
    headers: { accept: "application/json" },
    retries: 1,
  });
  let body: TokenResponse = {};
  try {
    body = res.json<TokenResponse>();
  } catch {
    throw new ConnectorError(`${provider.label} answered ${res.status} without a token`);
  }
  if (!res.ok || !body.access_token) {
    if (body.error === "invalid_grant") throw new ConnectorError(`${provider.label} access was revoked or expired. Reconnect the account on the Connections page`);
    if (body.error === "invalid_client") throw new ConnectorError(`${provider.label} rejected this instance's OAuth app. Check ${provider.env.slice(0, 2).join(" and ")}`);
    throw new ConnectorError(`${provider.label} token request failed (${res.status}${body.error ? `, ${body.error}` : ""})`);
  }
  return body as Required<Pick<TokenResponse, "access_token">> & TokenResponse;
}

/**
 * A valid access token for an OAuth connection, refreshing it (and saving the new one)
 * when it expires within a minute.
 */
export async function accessToken(ctx: ConnectorContext<unknown, OAuthSecret>, providerId: OAuthProviderId): Promise<string> {
  const secret = ctx.secret;
  if (secret.accessToken && secret.expiresAt && secret.expiresAt > Date.now() + 60_000) return secret.accessToken;
  const provider = oauthProvider(providerId);
  const body = await tokenRequest(ctx.http, provider, { grant_type: "refresh_token", refresh_token: secret.refreshToken });
  const next: OAuthSecret = {
    ...secret,
    accessToken: body.access_token,
    expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000,
    // Microsoft rotates refresh tokens; Google usually doesn't send a new one.
    ...(body.refresh_token ? { refreshToken: body.refresh_token } : {}),
    ...(body.scope ? { scope: body.scope } : {}),
  };
  await ctx.saveSecret(next);
  return body.access_token;
}

/** A provider API call with the connection's bearer token, mapping auth failures to a clear message. */
export async function oauthJson<T>(ctx: ConnectorContext<unknown, OAuthSecret>, providerId: OAuthProviderId, req: Parameters<HttpClient["json"]>[0]): Promise<T> {
  const token = await accessToken(ctx, providerId);
  try {
    return await ctx.http.json<T>({ ...req, signal: req.signal ?? ctx.signal, headers: { ...req.headers, authorization: `Bearer ${token}` } });
  } catch (e) {
    if (e instanceof HttpError && (e.status === 401 || e.status === 403)) {
      const label = oauthProvider(providerId).label;
      throw new ConnectorError(
        e.status === 401
          ? `${label} no longer accepts this connection's sign-in. Reconnect the account on the Connections page`
          : `${label} refused access (403). The account may lack a permission this integration needs; reconnect and grant it`,
      );
    }
    throw e;
  }
}
