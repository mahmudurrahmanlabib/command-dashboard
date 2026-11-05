/**
 * Used only by `pnpm auth:generate` to emit packages/db/src/schema/auth.ts.
 * It mirrors the runtime plugin set without importing the database.
 */
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { authPlugins } from "./auth-plugins";

export const auth = betterAuth({
  baseURL: "http://localhost:3000",
  secret: "schema-generation-only-not-a-real-secret-000000",
  database: drizzleAdapter({} as never, { provider: "pg" }),
  emailAndPassword: { enabled: true },
  plugins: authPlugins({
    publicUrl: "http://localhost:3000",
    allowDynamicRegistration: true,
    sendInvitation: async () => {},
  }),
});
