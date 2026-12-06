FROM docker.io/library/node:24-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54 AS build
WORKDIR /build
COPY package.json package-lock.json .npmrc ./
COPY apps/web/package.json apps/web/package.json
COPY packages/domain/package.json packages/domain/package.json
COPY packages/application/package.json packages/application/package.json
RUN npm ci
COPY scripts/cloud-sql-migration-runner.ts scripts/registry-migration-preflight.ts ./scripts/
RUN ./node_modules/.bin/esbuild scripts/cloud-sql-migration-runner.ts scripts/registry-migration-preflight.ts \
      --platform=node --packages=external --format=esm --target=node24 \
      --outdir=/build/out

FROM docker.io/library/node:24-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54 AS cli
ADD --checksum=sha256:b0396e9d8770a3770adce7e20ddf6b0b65b60a32f91bd54a143705bc91095078 \
  https://github.com/supabase/cli/releases/download/v3.5.0/supabase_3.5.0_linux_amd64.apk \
  /tmp/supabase.apk
RUN apk add --no-network --allow-untrusted /tmp/supabase.apk >/dev/null \
 && test "$(supabase --version | head -n1)" = "3.5.0"

FROM gcr.io/cloud-sql-connectors/cloud-sql-proxy@sha256:66c84ac0dbbe2bb75fd0c7fcd28af52c0de2eadf7ae94fa37e9e7f17d75d6098 AS proxy

FROM docker.io/library/node:24-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54 AS runner
ENV NODE_ENV=production \
    HOME=/home/nonroot \
    SUPABASE_BIN=/usr/local/bin/supabase
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY apps/web/package.json apps/web/package.json
COPY packages/domain/package.json packages/domain/package.json
COPY packages/application/package.json packages/application/package.json
RUN apk upgrade --no-cache \
 && npm ci --omit=dev \
 && npm cache clean --force \
 && mkdir -p /home/nonroot \
 && chown 65532:65532 /home/nonroot
COPY --from=build /build/out/cloud-sql-migration-runner.js ./runner.mjs
COPY --from=build /build/out/registry-migration-preflight.js ./registry-migration-preflight.js
COPY --from=cli /usr/bin/supabase /usr/local/bin/supabase
COPY --from=proxy /cloud-sql-proxy /cloud-sql-proxy
COPY scripts/cloud-sql-migration-manifest.json ./scripts/cloud-sql-migration-manifest.json
COPY scripts/cloud-sql-migration-acl-ledger.json ./scripts/cloud-sql-migration-acl-ledger.json
COPY supabase/config.toml ./supabase/config.toml
COPY supabase/migrations ./supabase/migrations
RUN chmod 0555 /cloud-sql-proxy \
 && chmod -R a+rX /app \
 && test "$(HOME=/tmp/d3d-build-check supabase --version | head -n1)" = "3.5.0" \
 && rm -rf /tmp/d3d-build-check \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
 && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
USER 65532:65532
ENTRYPOINT ["node","/app/runner.mjs"]
