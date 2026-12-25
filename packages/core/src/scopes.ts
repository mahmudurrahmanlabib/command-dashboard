/**
 * OAuth scopes granted to AI clients (PRD 8.10). Effective access is always
 * the user's role permissions INTERSECTED with the token's scopes. A scope
 * never grants anything the user's role doesn't already allow.
 */
export const MCP_SCOPES = [
  "dashboard:read",
  "dashboard:write",
  "resource:read",
  "resource:organize",
  "integration:metadata:read",
  "content:read",
  "content:write",
] as const;

export type McpScope = (typeof MCP_SCOPES)[number];

export const SCOPE_DESCRIPTIONS: Record<McpScope, string> = {
  "dashboard:read": "See dashboards you have access to",
  "dashboard:write": "Propose dashboard changes for your approval",
  "resource:read": "See applications, domains, servers and other resources you have access to",
  "resource:organize": "Propose how resources are organized (products, assignments, rules) for your approval",
  "integration:metadata:read": "See which connections exist (never their credentials)",
  "content:read": "See your content calendar: posts, tasks and ideas",
  "content:write": "Add and change posts, tasks and ideas directly, without asking first (every change can be undone)",
};

export function isMcpScope(value: string): value is McpScope {
  return (MCP_SCOPES as readonly string[]).includes(value);
}
