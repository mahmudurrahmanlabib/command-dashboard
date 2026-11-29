/**
 * Every connector Command ships with, by provider id. Adding an integration
 * is a new file in connectors/ and one line here: the Connections page, the
 * form, the scheduler and the dashboards pick it up from this list.
 */
import { anthropic } from "./connectors/anthropic";
import { calcom } from "./connectors/calcom";
import { caldav } from "./connectors/caldav";
import { cloudflare } from "./connectors/cloudflare";
import { gmail, slackConnector } from "./connectors/communication";
import { github } from "./connectors/github";
import { googleCalendar } from "./connectors/google-calendar";
import { hermes } from "./connectors/hermes";
import { docker, grafana, pihole, portainer, proxmox } from "./connectors/homelab";
import { icsFeed } from "./connectors/ics-feed";
import { ollama, openai, openaiCompatible } from "./connectors/openai";
import { outlookCalendar } from "./connectors/outlook-calendar";
import { plausible } from "./connectors/plausible";
import { prometheus } from "./connectors/prometheus";
import { stripe } from "./connectors/stripe";
import { uptimeKuma } from "./connectors/uptime-kuma";
import { CONNECTOR_CATEGORIES, type ConnectorDefinition } from "./connectors";
import { oauthConfigured, oauthProvider } from "./oauth-tokens";

const BUILT_IN: ConnectorDefinition[] = [
  googleCalendar,
  outlookCalendar,
  calcom,
  caldav,
  icsFeed,
  stripe,
  plausible,
  github,
  anthropic,
  openai,
  openaiCompatible,
  ollama,
  hermes,
  uptimeKuma,
  prometheus,
  grafana,
  cloudflare,
  docker,
  portainer,
  proxmox,
  pihole,
  gmail,
  slackConnector,
];

const registry = new Map<string, ConnectorDefinition>(BUILT_IN.map((c) => [c.provider, c]));

export function getConnector(provider: string): ConnectorDefinition | undefined {
  return registry.get(provider);
}

/** For tests: replace or add a connector. */
export function registerConnector(connector: ConnectorDefinition) {
  registry.set(connector.provider, connector);
}

/** For tests: put the built-in connector back, or remove one that has none. */
export function unregisterConnector(provider: string) {
  const builtIn = BUILT_IN.find((c) => c.provider === provider);
  if (builtIn) registry.set(provider, builtIn);
  else registry.delete(provider);
}

export function knownProviders(): string[] {
  return [...registry.keys()];
}

/** What the UI needs to show and fill a connector's form. No functions, no secrets. */
export type ConnectorInfo = {
  provider: string;
  displayName: string;
  description: string;
  category: ConnectorDefinition["category"];
  categoryLabel: string;
  logo: string | null;
  docsUrl: string | null;
  auth: ConnectorDefinition["auth"]["kind"];
  oauth: { provider: string; label: string; configured: boolean; env: string[]; consoleUrl: string } | null;
  configFields: ConnectorDefinition["configFields"];
  credentialFields: ConnectorDefinition["credentialFields"];
  capabilities: ConnectorDefinition["capabilities"];
  requiredPermissions: string[];
  privateNetwork: boolean;
  minSyncMinutes: number;
};

export function connectorCatalog(): ConnectorInfo[] {
  return [...registry.values()].map((c) => {
    const oauth = c.auth.kind === "oauth2" ? oauthProvider(c.auth.oauthProvider) : null;
    return {
      provider: c.provider,
      displayName: c.displayName,
      description: c.description,
      category: c.category,
      categoryLabel: CONNECTOR_CATEGORIES.find((x) => x.id === c.category)?.label ?? c.category,
      logo: c.logo ?? null,
      docsUrl: c.docsUrl ?? null,
      auth: c.auth.kind,
      oauth: oauth ? { provider: oauth.id, label: oauth.label, configured: oauthConfigured(oauth.id), env: oauth.env, consoleUrl: oauth.consoleUrl } : null,
      configFields: c.configFields,
      credentialFields: c.credentialFields,
      capabilities: c.capabilities,
      requiredPermissions: c.requiredPermissions,
      privateNetwork: !!c.privateNetwork,
      minSyncMinutes: Math.ceil(c.minSyncIntervalSeconds / 60),
    };
  });
}
