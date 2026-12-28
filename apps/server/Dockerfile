# ---- shared tools ----
FROM public.ecr.aws/docker/library/node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@9.12.0 --activate
WORKDIR /app

# ---- all libraries (cached until a package.json changes) ----
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
COPY apps/server/package.json ./apps/server/
COPY packages/shared/package.json ./packages/shared/
COPY packages/observability/package.json ./packages/observability/
COPY packages/database/package.json ./packages/database/
COPY packages/env/package.json ./packages/env/
COPY packages/typescript-config/package.json ./packages/typescript-config/
COPY packages/eslint-config/package.json ./packages/eslint-config/
RUN pnpm install --frozen-lockfile

# ---- build the code ----
FROM deps AS builder
COPY . .
RUN pnpm turbo run build --filter=@siteflow/server...

# ---- DEV: all tools, auto-reload ----
FROM builder AS dev
ENV NODE_ENV=development
EXPOSE 3000
CMD ["pnpm", "--filter", "@siteflow/server", "dev"]

# ---- remove dev-only libraries ----
FROM builder AS pruned
RUN find . -name node_modules -type d -prune -exec rm -rf {} + \
 && CI=true pnpm install --prod --frozen-lockfile --filter=@siteflow/server...
# ---- MIGRATE: has the dev tools, runs once per deploy ----
FROM builder AS migrate
CMD ["pnpm", "--filter", "@siteflow/database", "run", "db:migrate"]
# ---- PROD: keep LAST so it's the default ----
FROM base AS prod
ENV NODE_ENV=production
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 appuser
COPY --from=pruned /app/package.json ./
COPY --from=pruned /app/node_modules ./node_modules
COPY --from=pruned /app/apps/server ./apps/server
COPY --from=pruned /app/packages ./packages
USER appuser
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget --spider -q http://127.0.0.1:3000/health || exit 1
CMD ["node", "apps/server/dist/index.js"]