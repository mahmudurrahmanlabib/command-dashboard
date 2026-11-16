"use client";
import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { adminClient, organizationClient, twoFactorClient, usernameClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

export const authClient = createAuthClient({
  plugins: [usernameClient(), twoFactorClient(), organizationClient(), adminClient(), oauthProviderClient()],
});
