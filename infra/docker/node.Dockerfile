# Builds the API and the web app from the repository root:
#   docker build -f infra/docker/node.Dockerfile --target api .
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

FROM base AS source
COPY package.json ./
RUN corepack enable && corepack install
# Downloads depend on the lockfile only, so source changes reuse this layer.
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm fetch
COPY . .
RUN pnpm install --offline --frozen-lockfile --ignore-scripts
RUN pnpm --filter './packages/*' build

FROM source AS api-build
RUN pnpm --filter @dental/api build
# Reinstall with only what the API needs at run time.
RUN rm -rf node_modules apps/*/node_modules packages/*/node_modules \
  && pnpm install --offline --frozen-lockfile --ignore-scripts --prod --filter @dental/api...

FROM source AS web-build
# Browser code, page links and the content security policy contain this address, so it is fixed at build time.
ARG PUBLIC_URL
ENV NEXT_PUBLIC_API_URL=$PUBLIC_URL SITE_URL=$PUBLIC_URL NEXT_STANDALONE=true
RUN test -n "$PUBLIC_URL" && pnpm --filter @dental/web build

FROM base AS api
ENV NODE_ENV=production
COPY --from=api-build /app/package.json ./
COPY --from=api-build /app/node_modules ./node_modules
COPY --from=api-build /app/packages ./packages
COPY --from=api-build /app/apps/api ./apps/api
# A new volume mounted here takes over this owner.
RUN install -d -o node -g node -m 700 /data/images
USER node
CMD ["node", "apps/api/dist/main.js"]

FROM base AS web
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000
COPY --from=web-build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=web-build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=web-build --chown=node:node /app/apps/web/public ./apps/web/public
USER node
CMD ["node", "apps/web/server.js"]
