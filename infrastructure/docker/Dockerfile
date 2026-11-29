# Humanity reference node: publisher, Witness or Guardian, without any Cloudflare dependency.
# Build from the repository root:  docker build -f infrastructure/docker/Dockerfile -t humanity-node .

FROM node:20-bookworm-slim AS build
WORKDIR /src
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile \
 && pnpm --filter @humanity/cli build \
 && (pnpm --filter @humanity/web build || echo "web build skipped")

FROM node:20-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
# The only native dependency; everything else is bundled into a single file.
RUN npm install --omit=dev --no-audit --no-fund better-sqlite3@11.10.0 && npm cache clean --force
COPY --from=build /src/tools/humanity-cli/dist/humanity.mjs /app/humanity.mjs
COPY --from=build /src/apps/web/dist /app/web
COPY --from=build /src/apps/reader /app/reader
COPY --from=build /src/verifiers/python /app/verifier
COPY --from=build /src/PROTOCOL.md /src/LICENSE /app/
RUN useradd --system --uid 10001 humanity && mkdir -p /network /data && chown -R humanity /network /data
USER humanity
VOLUME ["/network", "/data"]
ENTRYPOINT ["node", "/app/humanity.mjs"]
CMD ["help"]
