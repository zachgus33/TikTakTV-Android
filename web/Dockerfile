FROM node:26-bookworm-slim AS build
WORKDIR /app/web/client
COPY web/client/package.json web/client/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/client/ ./
COPY web/dist/ /app/web/dist/
COPY web/server/ /app/web/server/
COPY web/shared/ /app/web/shared/
ARG NUVIO_SUPABASE_URL
ARG NUVIO_SUPABASE_ANON_KEY
ARG TIKTAKTV_BUILD_SHA=unknown
ENV NUVIO_SUPABASE_URL=$NUVIO_SUPABASE_URL \
    NUVIO_SUPABASE_ANON_KEY=$NUVIO_SUPABASE_ANON_KEY \
    TIKTAKTV_BUILD_SHA=$TIKTAKTV_BUILD_SHA
RUN npm run build

FROM node:26-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build --chown=node:node /app/web/client/dist/ ./web/client/dist/
COPY --chown=node:node web/server/*.mjs ./web/server/
COPY --chown=node:node web/server/anilist-callback.html ./web/server/
COPY --chown=node:node web/shared/*.mjs ./web/shared/
COPY LICENSE ./LICENSE
ENV NODE_ENV=production PORT=8000 TIKTAKTV_HOST=0.0.0.0 TIKTAKTV_ALLOW_PRIVATE_MEDIA=0
LABEL org.opencontainers.image.source="https://github.com/zachgus33/TikTakTV-Android" \
      org.opencontainers.image.licenses="GPL-3.0-only"
USER node
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:8000').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "web/server/dev.mjs"]
