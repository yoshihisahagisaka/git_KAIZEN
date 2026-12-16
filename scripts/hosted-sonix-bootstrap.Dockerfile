FROM docker.io/library/node:24-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54 AS build
WORKDIR /build
COPY package.json package-lock.json .npmrc ./
COPY apps/web/package.json apps/web/package.json
COPY packages/domain/package.json packages/domain/package.json
COPY packages/application/package.json packages/application/package.json
RUN npm ci
COPY scripts/cloud-sql-migration-manifest.json scripts/hosted-additional-operator-bootstrap.ts scripts/hosted-sonix-synthetic-prerequisites.ts scripts/hosted-sonix-bootstrap.ts scripts/d4b3r5-contract-config.ts scripts/d4b3r5-contract-correction.ts scripts/d4b3r5-browser-readback.ts scripts/d4b3-grant-plan.ts scripts/d4b3r5-grant-plan.ts ./scripts/
COPY apps/web/src/server/persistence/join-repository.ts apps/web/src/server/persistence/database.ts apps/web/src/server/persistence/scoped-grant-manager.ts ./apps/web/src/server/persistence/
COPY packages/domain/src/join.ts ./packages/domain/src/
RUN ./node_modules/.bin/esbuild scripts/hosted-sonix-bootstrap.ts --bundle --platform=node --packages=external --format=esm --target=node24 --outfile=/build/bootstrap.mjs

FROM gcr.io/cloud-sql-connectors/cloud-sql-proxy@sha256:d9ba985eef27edaa08b1d9bb2166837e99e5146490c0601ca4f6bdec22c387df AS proxy

FROM docker.io/library/node:24-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54 AS runner
ENV NODE_ENV=production HOME=/home/nonroot
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY apps/web/package.json apps/web/package.json
COPY packages/domain/package.json packages/domain/package.json
COPY packages/application/package.json packages/application/package.json
RUN apk upgrade --no-cache && npm ci --omit=dev && npm cache clean --force \
 && mkdir -p /home/nonroot && chown 65532:65532 /home/nonroot \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
 && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
COPY --from=build /build/bootstrap.mjs ./bootstrap.mjs
COPY --from=proxy /cloud-sql-proxy /cloud-sql-proxy
RUN chmod 0555 /cloud-sql-proxy && chmod -R a+rX /app
USER 65532:65532
ENTRYPOINT ["node","/app/bootstrap.mjs"]
