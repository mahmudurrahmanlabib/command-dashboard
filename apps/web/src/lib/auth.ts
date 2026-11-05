import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { and, count, eq, gt } from "drizzle-orm";
import { getDb, schema } from "@command/db";
import { authPlugins } from "./auth-plugins";
import { env } from "./env";
import { sendMail } from "./mail";

const db = getDb();

async function userCount() {
  const [row] = await db.select({ n: count() }).from(schema.user);
  return row?.n ?? 0;
}

async function hasPendingInvitation(email: string) {
  const [row] = await db
    .select({ id: schema.invitation.id })
    .from(schema.invitation)
    .where(and(eq(schema.invitation.email, email.toLowerCase()), eq(schema.invitation.status, "pending"), gt(schema.invitation.expiresAt, new Date())))
    .limit(1);
  return Boolean(row);
}

export const auth = betterAuth({
  appName: "Command",
  baseURL: env.publicUrl,
  secret: env.authSecret,
  database: drizzleAdapter(db, { provider: "pg", schema }),
  trustedOrigins: [env.publicUrl],
  telemetry: { enabled: false },
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 10,
    sendResetPassword: async ({ user, url }) => {
      await sendMail({ to: user.email, subject: "Reset your Command password", text: `Reset your password: ${url}` });
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 14,
    updateAge: 60 * 60 * 24,
  },
  rateLimit: { enabled: true, window: 60, max: 120 },
  databaseHooks: {
    user: {
      create: {
        // The first account on a fresh instance becomes the instance admin (PRD 9.5 step 1).
        before: async (user) => ({ data: { ...user, role: (await userCount()) === 0 ? "admin" : "user" } }),
      },
    },
  },
  hooks: {
    // Registration is closed: only the very first user, or someone with a pending invitation (FR-AUTH-001).
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== "/sign-up/email") return;
      const email = String((ctx.body as { email?: string } | undefined)?.email ?? "");
      if ((await userCount()) === 0) return;
      if (email && (await hasPendingInvitation(email))) return;
      throw new APIError("FORBIDDEN", { message: "Sign-up is by invitation only. Ask an organization admin to invite you." });
    }),
  },
  plugins: [
    ...authPlugins({
      publicUrl: env.publicUrl,
      allowDynamicRegistration: env.mcpAllowDynamicRegistration,
      sendInvitation: async (inv) => {
        const link = `${env.publicUrl}/invite/${inv.id}`;
        await sendMail({
          to: inv.email,
          subject: `You're invited to ${inv.organizationName} on Command`,
          text: `${inv.inviterEmail} invited you to join ${inv.organizationName} as ${inv.role}.\n\nAccept: ${link}`,
        });
      },
    }),
    nextCookies(),
  ],
});

export type Session = typeof auth.$Infer.Session;
export { userCount };
