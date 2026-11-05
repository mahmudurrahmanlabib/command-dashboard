/** Deployment-level settings (PRD 13.3). Everything else is managed in the UI. */
const publicUrl = (process.env.COMMAND_PUBLIC_URL ?? "http://localhost:3000").replace(/\/$/, "");

export const env = {
  publicUrl,
  authSecret: process.env.BETTER_AUTH_SECRET,
  mcpEnabled: process.env.COMMAND_MCP_ENABLED !== "false",
  mcpAllowDynamicRegistration: process.env.COMMAND_MCP_ALLOW_DYNAMIC_REGISTRATION !== "false",
  mcpResource: `${publicUrl}/api/mcp`,
  smtpConfigured: Boolean(process.env.SMTP_URL),
};
