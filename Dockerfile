FROM node:24-alpine3.22 AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /app

FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/web/package.json apps/web/
COPY packages/db/package.json packages/db/
COPY packages/core/package.json packages/core/
COPY packages/mcp/package.json packages/mcp/
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
RUN pnpm --filter @command/web build

# A tiny, separate install for the migration runner, so the app image stays lean.
FROM base AS migrator
WORKDIR /migrator
RUN npm init -y >/dev/null && npm install --omit=dev --no-audit --no-fund drizzle-orm@0.45.4 pg@8.23.1

FROM node:24-alpine3.22 AS runner
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
RUN addgroup -S command && adduser -S command -G command
COPY --from=build --chown=command:command /app/apps/web/.next/standalone ./
COPY --from=build --chown=command:command /app/apps/web/.next/static ./apps/web/.next/static
# Standalone output leaves out public/ (provider icons); copy it next to server.js.
COPY --from=build --chown=command:command /app/apps/web/public ./apps/web/public
COPY --from=migrator /migrator/node_modules ./migrator/node_modules
COPY --from=build /app/packages/db/migrations ./migrator/migrations
COPY docker/migrate.mjs ./migrator/migrate.mjs
USER command
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null || exit 1
CMD ["sh", "-c", "node migrator/migrate.mjs && exec node apps/web/server.js"]
