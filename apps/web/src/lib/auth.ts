import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { getDb, schema } from "@command/db";
import { authPlugins, userAdditionalFields } from "./auth-plugins";
import { env } from "./env";

const db = getDb();

/**
 * People, passwords, organizations and memberships come from command.yaml
 * (ADR-0007) or are changed through Command's own server actions, which go
 * through core and mark what changed (ADR-0012). Better Auth's endpoints for
 * the same things would skip both, so they're closed. Sign-in is by username only.
 */
const MANAGED_IN_CONFIG = [
  /^\/sign-up\//,
  /^\/sign-in\/email$/,
  /^\/(change-email|change-password|set-password|reset-password|request-password-reset|forget-password|update-user|delete-user)/,
  /^\/organization\/(create|update|delete|invite-member|cancel-invitation|accept-invitation|reject-invitation|add-member|remove-member|update-member-role|leave|create-team|update-team|remove-team|add-team-member|remove-team-member|create-role|update-role|delete-role)/,
  /^\/admin\/(create-user|update-user|set-role|set-user-password|remove-user|ban-user|unban-user|impersonate-user|stop-impersonating)/,
];

export const auth = betterAuth({
  appName: "Command",
  baseURL: env.publicUrl,
  secret: env.authSecret,
  database: drizzleAdapter(db, { provider: "pg", schema }),
  trustedOrigins: [env.publicUrl],
  telemetry: { enabled: false },
  emailAndPassword: { enabled: true, minPasswordLength: 10, disableSignUp: true },
  user: { additionalFields: userAdditionalFields },
  session: {
    expiresIn: 60 * 60 * 24 * 14,
    updateAge: 60 * 60 * 24,
  },
  rateLimit: {
    enabled: true,
    window: 60,
    max: 120,
    customRules: {
      "/sign-in/username": { window: 60, max: 10 },
      "/two-factor/verify-totp": { window: 60, max: 10 },
      "/two-factor/verify-backup-code": { window: 60, max: 10 },
    },
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (MANAGED_IN_CONFIG.some((re) => re.test(ctx.path))) {
        throw new APIError("FORBIDDEN", { message: "Accounts, passwords and memberships are managed in command.yaml. Ask whoever runs Command." });
      }
      if (ctx.path === "/two-factor/disable") {
        const session = await getSessionFromCtx(ctx);
        if ((session?.user as { twoFactorRequired?: boolean } | undefined)?.twoFactorRequired) {
          throw new APIError("FORBIDDEN", { message: "Two-factor authentication is required for your account in command.yaml." });
        }
      }
    }),
  },
  plugins: [...authPlugins({ publicUrl: env.publicUrl, allowDynamicRegistration: env.mcpAllowDynamicRegistration }), nextCookies()],
});

export type Session = typeof auth.$Infer.Session;
