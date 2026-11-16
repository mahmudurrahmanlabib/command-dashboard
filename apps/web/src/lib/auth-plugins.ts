/**
 * Better Auth plugin set shared by the runtime config (auth.ts) and by the
 * schema-generation config (auth-schema.config.ts), so the generated Drizzle
 * tables always match the plugins actually in use.
 *
 * People, organizations and memberships come from command.yaml (ADR-0007).
 * There is no sign-up, invitation or organization-creation flow; auth.ts
 * blocks those endpoints. Better Auth handles password sign-in by username,
 * TOTP two-factor, sessions and the OAuth server for MCP clients.
 */
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp } from "@better-auth/mcp";
import { admin, jwt, organization, twoFactor, username } from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements } from "better-auth/plugins/organization/access";
import { MCP_SCOPES } from "@command/core/scopes";

/* Organization roles (PRD 7.2). Command's own permission checks live in
 * @command/core/authz. Membership changes happen only through command.yaml. */
export const orgAc = createAccessControl(defaultStatements);

export const orgRoles = {
  owner: orgAc.newRole({ ac: ["read"] }),
  admin: orgAc.newRole({ ac: ["read"] }),
  editor: orgAc.newRole({ ac: ["read"] }),
  member: orgAc.newRole({ ac: ["read"] }),
  viewer: orgAc.newRole({ ac: ["read"] }),
};

/** Extra columns on Better Auth's user table. Set by the config sync, never by the user. */
export const userAdditionalFields = {
  /** command.yaml `two_factor: required`: the user must enroll TOTP before using Command. */
  twoFactorRequired: { type: "boolean", required: false, defaultValue: false, input: false },
} as const;

export type PluginEnv = {
  publicUrl: string;
  allowDynamicRegistration: boolean;
};

export function authPlugins(env: PluginEnv) {
  const mcpResource = `${env.publicUrl.replace(/\/$/, "")}/api/mcp`;
  return [
    username({
      minUsernameLength: 2,
      maxUsernameLength: 40,
      usernameValidator: (name) => /^[a-z0-9][a-z0-9._-]*$/.test(name),
    }),
    twoFactor({ issuer: "Command" }),
    admin({ defaultRole: "user", adminRoles: ["admin"] }),
    organization({
      ac: orgAc,
      roles: orgRoles,
      creatorRole: "owner",
      allowUserToCreateOrganization: false,
    }),
    jwt(),
    mcp({
      resource: mcpResource,
      loginPage: "/login",
      consentPage: "/consent",
      scopes: ["openid", "profile", "email", "offline_access", ...MCP_SCOPES],
      allowDynamicClientRegistration: env.allowDynamicRegistration,
      allowUnauthenticatedClientRegistration: env.allowDynamicRegistration,
    }),
    cimd({
      fetchClientMetadataResource,
      metadataProfile: "mcp-2026-07-28",
    }),
  ];
}
