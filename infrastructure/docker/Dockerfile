# Humanity HMP 2 node (Relay or Guardian), without any Cloudflare dependency.
# Build from the repository root:  docker build -f infrastructure/docker/Dockerfile -t humanity-node .
#
# Prepare a node directory once (the node key is written there, mode 0600), then start it:
#   docker run --rm -v "$PWD/node:/node" humanity-node node init --dir /node --network humanity-preview-3 \
#     --mode guardian --host 0.0.0.0 --peers https://humanmemoryprotocol.org
#   docker run -d -v "$PWD/node:/node" -p 127.0.0.1:8871:8871 humanity-node node start --config /node/node.json

FROM node:20-bookworm-slim AS build
WORKDIR /src
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile \
 && pnpm --filter @humanity/cli build

FROM node:20-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
# The only native dependency; everything else is bundled into a single file.
RUN npm install --omit=dev --no-audit --no-fund better-sqlite3@11.10.0 && npm cache clean --force
COPY --from=build /src/tools/humanity-cli/dist/humanity.mjs /app/humanity.mjs
COPY --from=build /src/verifiers/python /app/verifier
COPY --from=build /src/docs/specification/HMP-2.md /src/LICENSE /app/
RUN useradd --system --uid 10001 humanity && mkdir -p /node && chown -R humanity /node
USER humanity
VOLUME ["/node"]
ENTRYPOINT ["node", "/app/humanity.mjs"]
CMD ["help"]
