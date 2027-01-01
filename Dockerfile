# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS builder

WORKDIR /app

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build && pnpm prune --prod

FROM node:24-bookworm-slim AS runtime

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    ffmpeg \
    python3 \
    ca-certificates \
    curl \
  && curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp \
  && chmod a+rx /usr/local/bin/yt-dlp \
  && rm -rf /var/lib/apt/lists/*

COPY --from=builder /app/package.json /app/pnpm-lock.yaml ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server ./server
COPY --from=builder /app/docs/podcast-skill.md ./docs/podcast-skill.md

ENV NODE_ENV=production \
    COMMUTECAST_HOME=/data/commutecast \
    COMMUTECAST_OUTPUT_DIR=/data/episodes \
    PORT=10108 \
    HOST=0.0.0.0

RUN mkdir -p /data/commutecast /data/episodes \
  && chown -R node:node /app /data/commutecast /data/episodes

USER node

EXPOSE 10108

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:10108/api/health || exit 1

CMD ["./node_modules/.bin/tsx", "server/cli.ts", "serve", "--prod", "--host", "0.0.0.0", "--port", "10108"]
