/**
 * Better Auth plugin set shared by the runtime config (auth.ts) and by the
 * schema-generation config (auth-schema.config.ts), so the generated Drizzle
 * tables always match the plugins actually in use.
 */
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp } from "@better-auth/mcp";
import { admin, jwt, organization } from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements } from "better-auth/plugins/organization/access";
import { MCP_SCOPES } from "@command/core/scopes";

/* Organization roles (PRD 7.2). Command's own permission checks live in
 * @command/core/authz. These roles only govern Better Auth's org-management
 * endpoints: invitations, members, org settings. */
export const orgAc = createAccessControl(defaultStatements);

export const orgRoles = {
  owner: orgAc.newRole({
    organization: ["update", "delete"],
    member: ["create", "update", "delete"],
    invitation: ["create", "cancel"],
    team: ["create", "update", "delete"],
    ac: ["create", "read", "update", "delete"],
  }),
  admin: orgAc.newRole({
    organization: ["update"],
    member: ["create", "update", "delete"],
    invitation: ["create", "cancel"],
    team: ["create", "update", "delete"],
    ac: ["read"],
  }),
  editor: orgAc.newRole({ ac: ["read"] }),
  member: orgAc.newRole({ ac: ["read"] }),
  viewer: orgAc.newRole({ ac: ["read"] }),
};

export type PluginEnv = {
  publicUrl: string;
  allowDynamicRegistration: boolean;
  sendInvitation: (data: { id: string; email: string; organizationName: string; inviterEmail: string; role: string }) => Promise<void>;
};

export function authPlugins(env: PluginEnv) {
  const mcpResource = `${env.publicUrl.replace(/\/$/, "")}/api/mcp`;
  return [
    admin({ defaultRole: "user", adminRoles: ["admin"] }),
    organization({
      ac: orgAc,
      roles: orgRoles,
      creatorRole: "owner",
      // Only instance admins create organizations (PRD 7.2: Instance Admin "manages eligible organizations").
      allowUserToCreateOrganization: async (user) => (user as { role?: string | null }).role === "admin",
      invitationExpiresIn: 60 * 60 * 24 * 7,
      sendInvitationEmail: async (data) => {
        await env.sendInvitation({
          id: data.id,
          email: data.email,
          organizationName: data.organization.name,
          inviterEmail: data.inviter.user.email,
          role: String(data.role),
        });
      },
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
