# Sahaba in a container: the built site and the API worker on the local Workers runtime (workerd),
# with accounts and sync stored in a local D1 (SQLite) database under /data.

ARG NODE_VERSION=22
ARG WRANGLER_VERSION=4.177.0

# ---------- build: static site, prerendered pages and the bundled worker ----------
FROM node:${NODE_VERSION}-bookworm-slim AS build
ARG WRANGLER_VERSION
WORKDIR /app
ENV WRANGLER_SEND_METRICS=false \
    WRANGLER_HIDE_BANNER=true

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .
RUN npm run build \
  && node scripts/docker-wrangler-config.mjs bundle wrangler.bundle.json \
  && node scripts/docker-wrangler-config.mjs runtime wrangler.runtime.json \
  && npx --yes "wrangler@${WRANGLER_VERSION}" deploy --dry-run --config wrangler.bundle.json --outdir /out/worker

# ---------- runtime: only the site, the worker bundle and Wrangler ----------
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ARG WRANGLER_VERSION
ENV NODE_ENV=production \
    WRANGLER_SEND_METRICS=false \
    WRANGLER_HIDE_BANNER=true \
    PORT=8787 \
    DATA_DIR=/data

RUN npm install --global --no-audit --no-fund "wrangler@${WRANGLER_VERSION}" \
  && npm cache clean --force \
  && apt-get update \
  && apt-get install --yes --no-install-recommends ca-certificates curl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /out/worker ./worker
COPY --from=build --chown=node:node /app/wrangler.runtime.json ./wrangler.json
COPY --chown=node:node docker/entrypoint.sh /usr/local/bin/sahaba-entrypoint
RUN chmod 0755 /usr/local/bin/sahaba-entrypoint \
  && mkdir -p /data /home/node/.config \
  && chown -R node:node /data /home/node /app

USER node
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD curl --fail --silent --output /dev/null "http://127.0.0.1:${PORT}/api/me" || exit 1

ENTRYPOINT ["sahaba-entrypoint"]
