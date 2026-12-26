# SPDX-License-Identifier: MIT
# Copyright (C) 2026 unkernel contributors
# Standalone container image for T3OS in unkernel (web app + 279 MiB t3os.erofs
# + UP/SMP wasm kernels + VirGL/Vulkan wasm + embedded same-origin /wisp/ proxy).
FROM node:24-bookworm-slim AS builder

ARG T3OS_ASSETS_REPO=07rjain/unkernel
ARG T3OS_ASSETS_TAG=t3os-assets-v0.0.5-desktop

RUN apt-get update \
	&& apt-get install -y --no-install-recommends ca-certificates curl \
	&& rm -rf /var/lib/apt/lists/* \
	&& npm install -g pnpm@12.14.0

WORKDIR /src

# Download and verify prebuilt kernel, GPU wasm, and T3OS distro image in a
# dedicated cached layer so code-only rebuilds never re-fetch the 634 MiB image.
RUN set -eu; \
	base="https://github.com/${T3OS_ASSETS_REPO}/releases/download/${T3OS_ASSETS_TAG}"; \
	mkdir -p vendor/build/bundle vendor/build/distro vendor/build/gl-wasm vendor/build/vk; \
	curl -fsSL --retry 3 "$base/unkernel.wasm" -o vendor/build/bundle/unkernel.wasm; \
	curl -fsSL --retry 3 "$base/t3os.erofs"    -o vendor/build/distro/t3os.erofs; \
	curl -fsSL --retry 3 "$base/distros.json"  -o vendor/build/distro/distros.json; \
	curl -fsSL --retry 3 "$base/virgl.mjs"     -o vendor/build/gl-wasm/virgl.mjs; \
	curl -fsSL --retry 3 "$base/virgl.wasm"    -o vendor/build/gl-wasm/virgl.wasm; \
	curl -fsSL --retry 3 "$base/kwvk-naga.wasm" -o vendor/build/vk/kwvk-naga.wasm; \
	sha256sum -c <<'EOF'
afc466ff6a95373c20806ca3f78def37481f80556c396cddfec0cf6cd9e80fae  vendor/build/bundle/unkernel.wasm
a4c8ac2a05b1724030a3aef57d864169d89e173486fdfced98dc4a02075646b7  vendor/build/distro/t3os.erofs
4cf57b475c37e6af9a75683d757b643a2c7d1d6001c83a87d482b221fcb7c81b  vendor/build/distro/distros.json
ab244c6bbd34b22a36a3042b01acb92412d109ef7f6ca61c41abc1b2d8276115  vendor/build/gl-wasm/virgl.mjs
8d0fa5ff9ac7c9360f82fd3d88b530e2d9510076d0d6fef0a7ff2cb344d35979  vendor/build/gl-wasm/virgl.wasm
03231fb0ca6ce2214b9152739e6589c7713c6c2dba1f1226d0fb974ca8731f63  vendor/build/vk/kwvk-naga.wasm
EOF

# Install JS dependencies in a cached layer before copying app source.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY web/package.json web/tsconfig.json ./web/
RUN pnpm install --frozen-lockfile

# Copy the repository source (.dockerignore excludes vendor/, node_modules/, .git/).
COPY . .

# Build the static + Nitro server bundle with the embedded /wisp/ proxy enabled.
ENV KW_LOCAL=1
ENV KW_WISP=/wisp/
RUN pnpm -C web build

FROM node:24-bookworm-slim AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000

COPY --from=builder --chown=node:node /src/web/.output ./web/.output
COPY --from=builder --chown=node:node /src/web/server/serve.mjs ./web/server/serve.mjs
COPY --from=builder --chown=node:node /src/web/server/wisp.mjs ./web/server/wisp.mjs

USER node
EXPOSE 3000
CMD ["node", "/app/web/server/serve.mjs"]
