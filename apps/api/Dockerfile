# Build stage
FROM --platform=$BUILDPLATFORM node:24.19.0-alpine AS builder

# Install build dependencies in a single layer
RUN apk add --no-cache python3 make g++ && \
  corepack enable && \
  corepack prepare pnpm@10.7.0 --activate

WORKDIR /app

# Copy only package files first for better caching
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/typescript-config/package.json ./packages/typescript-config/
COPY packages/email/package.json ./packages/email/
COPY packages/libs/package.json ./packages/libs/
COPY packages/permissions/package.json ./packages/permissions/
COPY packages/apps/package.json ./packages/apps/
COPY packages/editor-schema/package.json ./packages/editor-schema/
COPY packages/whiteboard/package.json ./packages/whiteboard/
COPY apps/api/package.json ./apps/api/

# Install dependencies
RUN pnpm install --frozen-lockfile

# Copy source files
COPY packages/typescript-config ./packages/typescript-config
COPY packages/email ./packages/email
COPY packages/libs ./packages/libs
COPY packages/permissions ./packages/permissions
COPY packages/apps ./packages/apps
COPY packages/editor-schema ./packages/editor-schema
COPY packages/whiteboard ./packages/whiteboard
COPY i18n ./i18n
COPY apps/api ./apps/api
# PDF fonts: the CJK collection is too big for the repo, so fetch it pinned
RUN mkdir -p /app/apps/api/assets/fonts && \
  wget -q -O /app/apps/api/assets/fonts/NotoSansCJK-Regular.ttc https://github.com/notofonts/noto-cjk/raw/Sans2.004/Sans/OTC/NotoSansCJK-Regular.ttc && \
  echo "b76b0433203017ca80401b2ee0dd69350349871c4b19d504c34dbdd80541690a  /app/apps/api/assets/fonts/NotoSansCJK-Regular.ttc" | sha256sum -c -

# Build email package first
WORKDIR /app/packages/email
RUN pnpm run build

# Build permissions package
WORKDIR /app/packages/permissions
RUN pnpm run build

# Build the optional-app registry, units and quantity rules
WORKDIR /app/packages/apps
RUN pnpm run build

# Build the editor schema shared with the web editor
WORKDIR /app/packages/editor-schema
RUN pnpm run build

WORKDIR /app/packages/whiteboard
RUN pnpm run build

# Fix TypeScript config and build API
WORKDIR /app/apps/api
RUN sed -i 's/"extends": "@margaya\/typescript-config\/base.json"/"extends": "..\/..\/packages\/typescript-config\/base.json"/g' /app/apps/api/tsconfig.json && \
  pnpm run build

# Production dependencies stage - runs on the BUILD platform (native, no QEMU emulation).
# All API runtime deps are pure JavaScript (bcrypt was replaced with bcryptjs), so the
# resulting node_modules is architecture-independent and safe to copy into the arm64 runtime.
FROM --platform=$BUILDPLATFORM node:24.19.0-alpine AS prod-deps

RUN corepack enable && corepack prepare pnpm@10.7.0 --activate

WORKDIR /app

COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/typescript-config/package.json ./packages/typescript-config/
COPY packages/libs/package.json ./packages/libs/
COPY packages/email/package.json ./packages/email/
COPY packages/permissions/package.json ./packages/permissions/
COPY packages/apps/package.json ./packages/apps/
COPY packages/editor-schema/package.json ./packages/editor-schema/
COPY packages/whiteboard/package.json ./packages/whiteboard/
COPY apps/api/package.json ./apps/api/

RUN sed -i 's/"prepare": "husky"/"prepare": ""/g' package.json && \
  HUSKY=0 NODE_ENV=production pnpm install --prod --frozen-lockfile --no-optional

# @margaya/editor-schema imports yjs but declares it as a peer (one copy per
# app) plus a devDependency, so --prod leaves it unresolvable from the package.
# Link the API's own copy.
RUN ln -s ../../../apps/api/node_modules/yjs packages/editor-schema/node_modules/yjs
RUN mkdir -p packages/whiteboard/node_modules && ln -sfn ../../../apps/api/node_modules/yjs packages/whiteboard/node_modules/yjs

# Production stage - use specific version tag without SHA256
FROM node:24.19.0-alpine AS runtime

# Set up user in a single layer
RUN addgroup -g 1001 appuser && \
  adduser -u 1001 -G appuser -D appuser && \
  mkdir -p /app/apps/api/data/uploads && \
  chown -R appuser:appuser /app

WORKDIR /app
ENV NODE_ENV=production

# Production node_modules built natively on the build platform (pure JS, arch-independent)
COPY --from=prod-deps --chown=appuser:appuser /app ./

# Built application and workspace packages
COPY --from=builder --chown=appuser:appuser /app/apps/api/dist ./apps/api/dist
COPY --from=builder --chown=appuser:appuser /app/apps/api/drizzle ./apps/api/drizzle
COPY --from=builder --chown=appuser:appuser /app/apps/api/assets/fonts ./apps/api/assets/fonts
COPY --from=builder --chown=appuser:appuser /app/packages/email ./packages/email
COPY --from=builder --chown=appuser:appuser /app/packages/permissions ./packages/permissions
COPY --from=builder --chown=appuser:appuser /app/packages/apps/dist ./packages/apps/dist
COPY --from=builder --chown=appuser:appuser /app/packages/editor-schema/dist ./packages/editor-schema/dist
COPY --from=builder --chown=appuser:appuser /app/packages/whiteboard/dist ./packages/whiteboard/dist
# Margaya's guides, which Ask AI searches for questions about using Margaya
COPY --chown=appuser:appuser apps/docs/core ./apps/docs/core
ENV MARGAYA_DOCS_DIR=/app/apps/docs/core

# Fail the build early if the runtime dependency layout is broken on the target architecture
RUN cd /app/apps/api && node -e "const fs=require('fs');for(const m of ['bcryptjs','hono','pg','drizzle-orm','better-auth','ioredis','valibot','octokit','@modelcontextprotocol/sdk','@margaya/editor-schema']){fs.accessSync('node_modules/'+m+'/package.json')};fs.accessSync('node_modules/@margaya/editor-schema/dist/index.js')" && \
  node --input-type=module -e "for (const m of ['@margaya/editor-schema','@margaya/whiteboard','@margaya/email','@margaya/permissions']) await import(m)"

# 3D model conversion: the worker next to the bundle, and the CAD kernel as its
# own unmodified files with their licences (LGPL-2.1: replaceable, see docs)
RUN cd /app/apps/api && node -e "const fs=require('fs');const k='node_modules/occt-import-js/';for(const f of ['dist/model-conversion/worker.js',k+'LICENSE.md',k+'dist/occt-import-js.js',k+'dist/occt-import-js.wasm',k+'dist/license.occt.txt',k+'dist/license.occt-import-js.txt'])fs.accessSync(f)"

# Reading documents: its worker, and the PDF engine as WebAssembly
RUN cd /app/apps/api && node -e "const fs=require('fs');for(const f of ['dist/ai-extract/document-worker.js','node_modules/@embedpdf/pdfium/dist/pdfium.wasm'])fs.accessSync(f)"

# Switch to non-root user
USER appuser
WORKDIR /app/apps/api
EXPOSE 1337

# Add health check
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://127.0.0.1:1337/api/health || exit 1

CMD ["node", "--enable-source-maps", "dist/index.js"]
