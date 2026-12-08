# syntax=docker/dockerfile:1
FROM node:24-slim AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY apps/server/package.json apps/server/tsconfig.json ./apps/server/
COPY apps/web/package.json apps/web/tsconfig.json ./apps/web/

RUN npm ci --no-audit --no-fund

COPY packages/shared/src ./packages/shared/src
COPY apps/server/src ./apps/server/src
COPY apps/web ./apps/web

RUN npm run build

FROM node:24-slim AS runtime
ARG SOURCE_REVISION
LABEL org.opencontainers.image.revision=$SOURCE_REVISION
WORKDIR /app
ENV NODE_ENV=production
ENV PERSIM_HOST=0.0.0.0
ENV PERSIM_PORT=4200
ENV PERSIM_DB_PATH=/data/persim.db
ENV PERSIM_STATIC_DIR=/app/apps/web/dist

COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/server/package.json ./apps/server/
COPY apps/web/package.json ./apps/web/

RUN npm ci --omit=dev --workspace @persim/server --workspace @persim/shared --include-workspace-root=false --no-audit --no-fund \
  && npm cache clean --force \
  && rm -rf /root/.npm /tmp/* \
  && mkdir -p /data && chown -R node:node /data /app

COPY --from=builder --chown=node:node /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder --chown=node:node /app/apps/server/dist ./apps/server/dist
COPY --from=builder --chown=node:node /app/apps/web/dist ./apps/web/dist
# ProTable v3.1 PC admin kit, read at runtime when a v2 project gets a desktop endpoint.
COPY --chown=node:node apps/server/assets ./apps/server/assets

USER node
EXPOSE 4200
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PERSIM_PORT || 4200) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "apps/server/dist/index.js"]
