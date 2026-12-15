# Resiliencesoft Interview AI Next.js app — multi-stage production image
FROM node:22-bookworm-slim AS deps
WORKDIR /app
# Buildx sets TARGETARCH (amd64|arm64). Used to pick sharp's prebuilt CPU.
ARG TARGETARCH=amd64
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
# Lockfiles shared across macOS/Linux often skip the right optional native
# deps (npm#4828). Force linux+glibc sharp so libvips-cpp.so.* is present for
# `next build` (ERR_DLOPEN_FAILED otherwise).
RUN npm ci \
  && CPU="$([ "$TARGETARCH" = arm64 ] && echo arm64 || echo x64)" \
  && npm install --no-save --include=optional --os=linux --cpu="$CPU" --libc=glibc sharp@0.34.5 \
  && node -e "require('sharp'); console.log('sharp ok', require('sharp').versions)"

FROM node:22-bookworm-slim AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ARG NEXT_PUBLIC_APP_URL=http://localhost:3000
ARG NEXT_PUBLIC_VOICE_RELAY_URL=
ARG NEXT_PUBLIC_OPENAI_VOICE_RELAY_URL=
ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL
ENV NEXT_PUBLIC_VOICE_RELAY_URL=$NEXT_PUBLIC_VOICE_RELAY_URL
ENV NEXT_PUBLIC_OPENAI_VOICE_RELAY_URL=$NEXT_PUBLIC_OPENAI_VOICE_RELAY_URL
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production
# Prefer sharp's bundled libvips over any (missing) system copy.
ENV SHARP_IGNORE_GLOBAL_LIBVIPS=1
# Self-host Silero VAD + onnxruntime wasm under public/vad (no CDN).
RUN npm run vad:assets
RUN npm run build

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV SHARP_IGNORE_GLOBAL_LIBVIPS=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

# ffmpeg: converts browser recordings (Opus in MP4/WebM) to MP3 for
# "Re-transcribe from recording" (src/lib/transcript/retranscribe.ts).
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    ffmpeg \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd --system --gid 1001 nodejs \
  && useradd --system --uid 1001 --gid nodejs nextjs

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
# Standalone file tracing often misses sharp's dlopen'd libvips .so — copy natives.
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/sharp ./node_modules/sharp
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/@img ./node_modules/@img
# Media volume mount point; a new named volume copies this owner, so uploads can write.
RUN mkdir -p /app/storage && chown nextjs:nodejs /app/storage

USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]
